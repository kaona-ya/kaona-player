// Kaona Player: copies what src-tauri/src/video.rs builds on from Kaona
// Video's Rust side into src-tauri/video-src/ (generated, not in git).
//
//   node scripts/vendor-video.mjs
//
// Kaona Video is in video/ of this repository (git subtree, 28 Nov.); another
// place is given by KAONA_VIDEO_DIR (a Kaona Video root). Nothing is
// written there.
//
// What is copied:
//   - scan.rs, as it is (the local files: scan_video_folders,
//     inspect_local_video, local_media_info);
//   - offline.rs, with one change: its folder is `video-offline/` instead of
//     `offline/`, which in this app is Kaona Music's (its usage is counted
//     against the room given to the songs kept offline);
//   - fmp4.rs, as it is: offline.rs's own module (`#[path = "fmp4.rs"]`),
//     which makes a regular MP4 of the HLS segments of a film kept offline;
//   - mkv2mp4.rs, as it is: offline.rs's other module, which makes a regular
//     MP4 of a film's original file (an MKV) on the iPhone; it uses fmp4.rs
//     (`super::fmp4`) and nothing else;
//   - migrations.rs, written from the `let migrations = vec![…];` of Kaona
//     Video's lib.rs, with the files it includes (src/db/schema.sql) copied
//     beside it, in LF as Kaona Video's .gitattributes has them: a
//     migration's checksum is made of its bytes;
//   - COMMIT: Kaona Video's commit (`git rev-parse HEAD`), and the copied
//     files that differ from it, if any.
//
// To run again whenever Kaona Video's Rust side changes, then build.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const videoDir = resolve(process.env.KAONA_VIDEO_DIR || join(root, 'video'));
const srcDir = join(videoDir, 'src-tauri', 'src');
const outDir = join(root, 'src-tauri', 'video-src');

function fail(message) {
    console.error(`vendor-video: ${message}`);
    process.exit(1);
}

const libPath = join(srcDir, 'lib.rs');
if (!existsSync(libPath)) {
    fail(`Kaona Video introuvable dans ${videoDir} (pas de src-tauri/src/lib.rs) ; donner son dossier dans KAONA_VIDEO_DIR`);
}

/** The copied files, as paths from Kaona Video's root (for COMMIT). */
const sources = [];
function read(path) {
    sources.push(relative(videoDir, path).split(sep).join('/'));
    return readFileSync(path, 'utf8');
}

/** A module that must stand alone: inside video.rs, `crate::` is Kaona Music. */
function standalone(name, text) {
    if (/\bcrate::/.test(text)) fail(`${name} dépend maintenant du reste de Kaona Video (crate::) : à reprendre dans src-tauri/src/video.rs`);
    return text;
}

const files = new Map();

// The modules taken whole.
files.set('scan.rs', standalone('scan.rs', read(join(srcDir, 'scan.rs'))));
// The Atelier's "Assembler un film" (mkvmerge), as it is: it reaches scan.rs as `super::scan`.
files.set('atelier.rs', standalone('atelier.rs', read(join(srcDir, 'atelier.rs'))));

// offline.rs, in a folder of its own.
{
    const text = standalone('offline.rs', read(join(srcDir, 'offline.rs')));
    const from = 'base.join("offline")';
    if (text.split(from).length !== 2) fail(`offline.rs : « ${from} » attendu une fois (le dossier des films hors ligne)`);
    files.set('offline.rs', text.replace(from, 'base.join("video-offline")'));
    // Its modules, looked for beside it: in Kaona Video before the copy was made here.
    if (/#\[path = "fmp4\.rs"\]/.test(text)) files.set('fmp4.rs', standalone('fmp4.rs', read(join(srcDir, 'fmp4.rs'))));
    if (/#\[path = "mkv2mp4\.rs"\]/.test(text)) files.set('mkv2mp4.rs', standalone('mkv2mp4.rs', read(join(srcDir, 'mkv2mp4.rs'))));
}

// What a computer has, compiled on Windows and on the Mac (video.rs): libmpv, the screen's
// frequency, the windows of a second screen, the LG television. On the Mac the view under the page
// where mpv draws is Kaona Player's own since 15 Nov. (src-tauri/src/mac_film.rs, drawn at the
// screen's pace), not Kaona Video's mac_render.rs; mpv.rs calls it by that name. Inside video.rs
// they are `crate::video::…`, and Kaona Player keeps a folder of its own for the smoothness log.
{
    let mpv = read(join(srcDir, 'mpv.rs')).replace(/\bcrate::(screen_sync|mac_render)\b/g, 'crate::video::$1');
    if (/\bcrate::(?!video::)/.test(mpv)) fail('mpv.rs dépend d’un autre module de Kaona Video (crate::) : à reprendre dans src-tauri/src/video.rs');
    const folder = '"fr.lucasmoreau.kaona.video"';
    if (mpv.split(folder).length !== 2) fail(`mpv.rs : ${folder} attendu une fois (le dossier du journal de fluidité)`);
    // A release takes the libmpv it carries (beside the exe on Windows, Contents/Resources/lib on the
    // Mac), never the one of the folder it was built in: on the Mac that folder is on the same machine,
    // and mpv.rs looks there before Contents/Resources/lib.
    const manifest = /^( *)let manifest_dir = PathBuf::from\(env!\("CARGO_MANIFEST_DIR"\)\);\r?\n\1for n in names \{\r?\n\1 {4}paths\.push\(manifest_dir\.join\("lib"\)\.join\(n\)\);\r?\n\1\}/m;
    if ((mpv.match(new RegExp(manifest.source, 'gm')) || []).length !== 1) fail('mpv.rs : la recherche de libmpv dans CARGO_MANIFEST_DIR attendue une fois');
    mpv = mpv.replace(manifest, (block, pad) => [
        `${pad}// Kaona Player (vendor-video.mjs): the folder of the build, in a debug build only.`,
        `${pad}if cfg!(debug_assertions) {`,
        ...block.split(/\r?\n/).map((line) => '    ' + line),
        `${pad}}`,
    ].join('\n'));
    // No Lua script of mpv's on the Mac (osc, stats, auto_profiles, ytdl_hook…: Kaona Video uses none).
    // IINA's LuaJIT writes the code it compiles in memory it then makes executable, which the hardened
    // runtime Kaona Player is signed with kills at once (« Code Signature Invalid », tried on 14 Nov.).
    const osc = /^( *)api\.set_option\(ctx, "osc", "no"\)\?;/m;
    if ((mpv.match(new RegExp(osc.source, 'gm')) || []).length !== 1) fail('mpv.rs : « api.set_option(ctx, "osc", "no")?; » attendu une fois');
    // load-scripts covers the user's scripts only: each of mpv's own has an option of its own (mpv
    // 0.41, player/scripting.c), and an option an older or newer mpv does not know is let go.
    const LUA_OFF = ['load-scripts', 'ytdl', 'load-stats-overlay', 'load-console', 'load-osd-console', 'load-auto-profiles', 'load-select', 'load-positioning', 'load-commands', 'load-context-menu'];
    mpv = mpv.replace(osc, (line, pad) => [
        line,
        `${pad}// Kaona Player on the Mac (vendor-video.mjs): no Lua script, whose LuaJIT the hardened runtime kills.`,
        `${pad}#[cfg(target_os = "macos")]`,
        `${pad}for name in [${LUA_OFF.map((n) => `"${n}"`).join(', ')}] {`,
        `${pad}    let _ = api.set_option(ctx, name, "no");`,
        `${pad}}`,
    ].join('\n'));
    // Linux's own changes last (linuxMpv, below), each a `target_os = "linux"` block.
    files.set('mpv.rs', linuxMpv(mpv.replace(folder, '"fr.lucasmoreau.kaonaplayer"')));
    // The « Mode Smooth » local's VapourSynth script, mpv.rs's include_str! beside it (since 24 Nov.).
    if (/include_str!\("smooth_local\.vpy"\)/.test(mpv)) files.set('smooth_local.vpy', read(join(srcDir, 'smooth_local.vpy')));
    for (const name of ['screen_sync.rs', 'winmove.rs', 'lgtv.rs']) files.set(name, standalone(name, read(join(srcDir, name))));
    // « Préparer en 60 i/s » (Kaona Video's prepare60.rs, since 25 Nov.): a film computed once at 59.94 fps on the
    // computer. It finds the Smooth pack through mpv.rs (`crate::mpv::smooth_paths`, here `crate::video::mpv`), and
    // its VapourSynth script is an include_str! beside it.
    if (existsSync(join(srcDir, 'prepare60.rs'))) {
        const p60 = read(join(srcDir, 'prepare60.rs')).replace(/\bcrate::mpv::/g, 'crate::video::mpv::');
        if (/\bcrate::(?!video::)/.test(p60)) fail('prepare60.rs dépend d’un autre module de Kaona Video (crate::) : à reprendre dans src-tauri/src/video.rs');
        files.set('prepare60.rs', p60);
        if (/include_str!\("prepare60\.vpy"\)/.test(p60)) files.set('prepare60.vpy', read(join(srcDir, 'prepare60.vpy')));
    }
}

// Linux (Kaona Player only: Kaona Video has no Linux build). mpv cannot put its window under
// WebKitGTK's page, so there it draws through its render API (`vo=libmpv`, as on the Mac) into a GL
// area under the page (src-tauri/src/linux_render.rs). Every change below is a `target_os = "linux"`
// of its own: Windows and the Mac compile what Kaona Video wrote. Each line is looked for once, and
// the copy stops if one has moved (docs/KAONA-PLAYER-LINUX.md).
function linuxMpv(original) {
    // The lines as they are in LF; the file keeps its own line endings.
    const crlf = original.includes('\r\n');
    let text = original.replace(/\r\n/g, '\n');
    const swap = (from, to, what) => {
        if (text.split(from).length !== 2) fail(`mpv.rs (Linux) : « ${from.trim().split('\n')[0]} » attendu une fois (${what})`);
        text = text.replace(from, () => to);
    };
    swap(
        '        #[cfg(not(target_os = "macos"))]\n        {\n            let wid = extract_wid(app)?;',
        '        #[cfg(not(any(target_os = "macos", target_os = "linux")))]\n        {\n            let wid = extract_wid(app)?;',
        'la fenêtre de mpv donnée par --wid, hors Mac et Linux'
    );
    swap(
        '        #[cfg(target_os = "macos")]\n        api.set_option(ctx, "vo", "libmpv")?;',
        '        #[cfg(any(target_os = "macos", target_os = "linux"))]\n        api.set_option(ctx, "vo", "libmpv")?;',
        'vo=libmpv, le rendu par l’API de mpv'
    );
    const macAttach = '            return Err(format!("Sortie vidéo macOS : {e}"));\n        }\n';
    swap(
        macAttach,
        macAttach +
            '        // Kaona Player on Linux: the same render API, into a GL area under the page (linux_render.rs).\n' +
            '        #[cfg(target_os = "linux")]\n' +
            '        if let Err(e) = crate::video::linux_render::attach(app, &api.lib_path, ctx) {\n' +
            '            unsafe { (api.terminate_destroy)(ctx) };\n' +
            '            return Err(format!("Sortie vidéo Linux : {e}"));\n' +
            '        }\n',
        'la sortie vidéo du Mac'
    );
    const macDetach = '                    #[cfg(target_os = "macos")]\n                    crate::video::mac_render::detach();\n';
    swap(
        macDetach,
        macDetach + '                    #[cfg(target_os = "linux")]\n                    crate::video::linux_render::detach();\n',
        'la sortie vidéo du Mac rendue avant mpv'
    );
    // No HDR sent to a Linux screen: mpv tone-maps to SDR (target-colorspace-hint=no); the frequency is GDK's.
    swap(
        '#[cfg(not(target_os = "windows"))]\nmod win_hdr {',
        '#[cfg(target_os = "linux")]\nmod win_hdr {\n' +
            '    use super::DisplayHdrInfo;\n' +
            '    pub fn query_or_set_hdr(_set_enable: Option<bool>) -> DisplayHdrInfo {\n' +
            '        DisplayHdrInfo { supported: false, enabled: false, bits_per_channel: 8, refresh_hz: crate::video::linux_render::refresh_hz() }\n' +
            '    }\n' +
            '}\n\n' +
            '#[cfg(not(any(target_os = "windows", target_os = "linux")))]\nmod win_hdr {',
        'l’écran sans HDR hors Windows'
    );
    // The film log (perf_log, every 10 s) does not ask for the screens' names on Linux: with vo=libmpv
    // mpv's video output answers that between two frames, and there it waits for the main thread's
    // next render (linux_render.rs), while the main thread waits for the answer. Both stood still
    // until mpv's 200 ms timeout, five frames lost every 10 s (trial « fluidite », 15 Nov.).
    swap(
        '        p("display-names"),\n',
        '        // Kaona Player on Linux (vendor-video.mjs): not asked, the answer waits for the film’s next frame (linux_render.rs).\n' +
            '        if cfg!(target_os = "linux") { "-".to_string() } else { p("display-names") },\n',
        'les noms des écrans dans le journal de fluidité'
    );
    return crlf ? text.replace(/\n/g, '\r\n') : text;
}

// The television's watcher (veille.rs; Lucas, 13 Nov.: Kaona Player takes it over): a process of
// Kaona Player's at Windows' start, under a « Run » value of its own. Its configuration and its lock
// stay in Kaona Video's folder: Kaona Video's pairing serves as it is, and whichever app's watcher
// starts first watches while the other stops at once (video.rs, take_over_watcher).
{
    const veille = read(join(srcDir, 'veille.rs')).replace(/\bcrate::(lgtv|winmove)\b/g, 'crate::video::$1');
    if (/\bcrate::(?!video::)/.test(veille)) fail('veille.rs dépend d’un autre module de Kaona Video (crate::) : à reprendre dans src-tauri/src/video.rs');
    const run = 'const RUN_VALUE: &str = "Kaona Video (veille de la TV)";';
    if (veille.split(run).length !== 2) fail(`veille.rs : « ${run} » attendu une fois (sa valeur « Run »)`);
    const folder = '"fr.lucasmoreau.kaona.video"';
    if (veille.split(folder).length !== 2) fail(`veille.rs : ${folder} attendu une fois (le dossier de sa configuration, partagé)`);
    files.set('veille.rs', veille.replace(run, 'pub const RUN_VALUE: &str = "Kaona Player (veille de la TV)";'));
}

// The migrations of sqlite:kaona-video.db, from lib.rs.
{
    const lib = read(libPath);
    const found = /^( *)let migrations = vec!\[\r?\n([\s\S]*?)\r?\n\1\];/m.exec(lib);
    if (!found) fail('lib.rs : « let migrations = vec![ … ]; » introuvable');
    const count = (found[2].match(/\bMigration \{/g) || []).length;
    if (!count) fail('lib.rs : aucune migration dans « let migrations »');
    const body = found[2].replace(/include_str!\(\s*"([^"]+)"\s*\)/g, (_all, path) => {
        const name = basename(path);
        // A file read into a migration: its bytes are its checksum, LF as in Kaona Video's own builds.
        const text = read(resolve(srcDir, path)).replace(/\r\n/g, '\n');
        if (files.has(name) && files.get(name) !== text) fail(`deux fichiers inclus portent le nom ${name}`);
        files.set(name, text);
        return `include_str!("${name}")`;
    });
    files.set(
        'migrations.rs',
        [
            "// Written by scripts/vendor-video.mjs from Kaona Video's src-tauri/src/lib.rs: do not edit.",
            '// The migrations of `sqlite:kaona-video.db`, as Kaona Video gives them to tauri-plugin-sql.',
            '',
            'use tauri_plugin_sql::{Migration, MigrationKind};',
            '',
            'pub fn migrations() -> Vec<Migration> {',
            '    vec![',
            body.replace(/\r\n/g, '\n'),
            '    ]',
            '}',
            '',
        ].join('\n')
    );
    console.log(`vendor-video: ${count} migration(s) de sqlite:kaona-video.db`);
}

// Kaona Video's commit, and what was copied from files that differ from it.
function git(...args) {
    try {
        return execFileSync('git', ['-C', videoDir, ...args], { encoding: 'utf8' }).trim();
    } catch (e) {
        fail(`git ${args.join(' ')} : ${e.message}`);
    }
}
const commit = git('rev-parse', 'HEAD');
const changed = git('status', '--porcelain', '--', ...sources)
    .split(/\r?\n/)
    .filter(Boolean);
files.set('COMMIT', [commit, ...changed.map((line) => `modified: ${line.trim()}`), ''].join('\n'));

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const [name, text] of files) writeFileSync(join(outDir, name), text);

// libmpv itself (Windows): 100 MB, in neither repository. Kaona Video's copy is taken as it is, to
// src-tauri/lib/ (a resource of the Windows build, tauri.player.windows.conf.json). The Mac's (44
// dylibs, 104 MB, from IINA through Kaona Video's setup-mpv.mjs) is taken on the Mac itself, from
// Kaona Video's folder there (scripts/release-player-macos-build.mjs, docs/KAONA-PLAYER-MAC.md).
{
    const name = 'libmpv-2.dll';
    const from = join(videoDir, 'src-tauri', 'lib', name);
    const to = join(root, 'src-tauri', 'lib', name);
    if (!existsSync(from)) {
        console.log(`vendor-video: pas de ${name} dans Kaona Video (npm run setup:mpv là-bas) : le mode Vidéo lira avec le lecteur de la page`);
    } else if (!existsSync(to) || statSync(to).size !== statSync(from).size || statSync(to).mtimeMs < statSync(from).mtimeMs) {
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(from, to);
        console.log(`vendor-video: ${name} (${(statSync(to).size / 1048576).toFixed(0)} Mo) -> src-tauri/lib/`);
    }
    // Its licence (LGPL), FFmpeg's (LGPL-3.0, linked in it) and the address of its sources go with it
    // (setup-mpv.mjs writes them).
    if (existsSync(from)) {
        for (const notice of ['libmpv-LICENSE.txt', 'libmpv-SOURCE.txt', 'libmpv-FFmpeg-LGPL-3.0.txt', 'libmpv-FFmpeg-GPL-3.0.txt']) {
            const nf = join(videoDir, 'src-tauri', 'lib', notice);
            if (!existsSync(nf)) {
                console.log(`vendor-video: pas de ${notice} dans Kaona Video (npm run setup:mpv là-bas)`);
                continue;
            }
            copyFileSync(nf, join(root, 'src-tauri', 'lib', notice));
        }
    }
}

// The Atelier's tools (Windows): MediaInfo CLI and its licence, official files at a version and a
// SHA-256 written in Kaona Video's scripts/setup-tools.mjs, taken from its src-tauri/lib/ as they are.
// Without them the Atelier still works, with ffprobe or Kaona's own reader (scan.rs), saying less.
if (process.platform === 'win32') {
    const names = ['mediainfo.exe', 'mediainfo-LICENSE.txt', 'mkvmerge.exe', 'mkvtoolnix-COPYING.txt', 'TOOLS.txt'];
    const missing = names.filter((n) => !existsSync(join(videoDir, 'src-tauri', 'lib', n)));
    if (missing.length) {
        console.log(`vendor-video: pas de ${missing.join(', ')} dans Kaona Video (npm run setup:video-tools) : l'Atelier lira sans MediaInfo`);
    } else {
        for (const name of names) {
            const from = join(videoDir, 'src-tauri', 'lib', name);
            const to = join(root, 'src-tauri', 'lib', name);
            if (existsSync(to) && statSync(to).size === statSync(from).size && statSync(to).mtimeMs >= statSync(from).mtimeMs) continue;
            mkdirSync(dirname(to), { recursive: true });
            copyFileSync(from, to);
            console.log(`vendor-video: ${name} -> src-tauri/lib/`);
        }
    }
}

console.log(`vendor-video: ${[...files.keys()].join(', ')} -> ${relative(root, outDir)} (Kaona Video ${commit.slice(0, 7)}${changed.length ? ', fichiers modifiés' : ''})`);
