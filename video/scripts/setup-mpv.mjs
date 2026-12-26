#!/usr/bin/env node
// Downloads libmpv-2.dll (with libplacebo, libdovi Dolby Vision P5/P7/P8, Vulkan and D3D11)
// into src-tauri/lib/ on Windows, or IINA's libmpv on macOS. Each archive is at a version and a
// SHA-256 written here: any other file is refused. To move to a newer build, change the release,
// the archive's name and its SHA-256 together.
//
// The publisher of the Windows builds removes the old ones after some weeks: KAONA_MPV_ARCHIVE
// gives a copy kept of the archive (checked against the same SHA-256).

import { existsSync, mkdirSync, rmSync, statSync, copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import _7z from '7zip-min';
import { libmpvLicenceOf, writeLibmpvNotices, completeLibmpvNotices, checkMacLibraries, describeMacCheck } from './libmpv-licence.mjs';

const unpack7z = (archive, dest) => new Promise((resolve, reject) => {
    _7z.unpack(archive, dest, (err) => (err ? reject(err) : resolve()));
});

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const libDir = join(rootDir, 'src-tauri', 'lib');
mkdirSync(libDir, { recursive: true });

// LGPL builds only: the others are GPL, which cannot go with Kaona Player's licence.
const WINDOWS = {
    release: '2026-12-24-af4a2cd749',
    x86_64: {
        asset: 'mpv-dev-lgpl-x86_64-20261224-git-af4a2cd749.7z',
        sha256: '5ab4db003d5f4b36f51c73ca6260df5b7f84de719239f05c30d5dd7b860dd51a',
    },
    aarch64: {
        asset: 'mpv-dev-lgpl-aarch64-20261224-git-af4a2cd749.7z',
        sha256: 'dbb2f6636016c114d508115207e6712a335cd05324c2477a1058034b3946e784',
    },
};
const MAC = {
    release: 'v1.5.2',
    asset: 'IINA.v1.5.2.dmg',
    sha256: '59f72c0ce3d70f929ced4e4343124705db55fb2aa1acf46d7c8dd1e5b7134b17',
};

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Puts the archive at `path` once its SHA-256 is the expected one; nothing else is ever written there. */
async function pinnedArchive(path, url, expected) {
    if (existsSync(path)) {
        if (sha256(readFileSync(path)) === expected) return;
        rmSync(path, { force: true });
    }
    const kept = process.env.KAONA_MPV_ARCHIVE;
    let buf;
    if (kept) {
        buf = readFileSync(kept);
    } else {
        console.log(`[setup:mpv] Téléchargement de ${url.split('/').pop()}...`);
        const dl = await fetch(url, { headers: { 'User-Agent': 'Kaona-Video-Setup' } });
        if (!dl.ok) throw new Error(`Échec du téléchargement: ${dl.status}`);
        buf = Buffer.from(await dl.arrayBuffer());
    }
    const got = sha256(buf);
    if (got !== expected) throw new Error(`${url.split('/').pop()} : empreinte inattendue (${got}), archive refusée`);
    await writeFile(path, buf);
}

async function main() {
    if (process.platform === 'win32') {
        const targetDll = join(libDir, 'libmpv-2.dll');
        if (existsSync(targetDll) && statSync(targetDll).size > 5_000_000 && !process.argv.includes('--force')) {
            console.log(`[setup:mpv] libmpv-2.dll déjà présent (${(statSync(targetDll).size / 1048576).toFixed(1)} Mo) dans src-tauri/lib/`);
            const licence = libmpvLicenceOf(targetDll);
            if (licence !== 'lgpl') throw new Error(`libmpv-2.dll n'est pas une version LGPL (${licence}) : relancez « npm run setup:mpv -- --force »`);
            // A folder set up before FFmpeg's licences were added gets them, its libmpv-SOURCE.txt kept.
            const added = completeLibmpvNotices(libDir);
            if (added.length) console.log(`[setup:mpv] Licences de libmpv et de FFmpeg complétées à côté de la DLL (${added.join(', ')})`);
            console.log(`[setup:mpv] DLL gardée telle quelle ; « npm run setup:mpv -- --force » pose celle du dépôt (${WINDOWS.release}).`);
            return;
        }

        const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
        const asset = WINDOWS[arch];
        const url = `https://github.com/zhongfly/mpv-winbuild/releases/download/${WINDOWS.release}/${asset.asset}`;
        const tmpArchive = join(libDir, asset.asset);
        const tmpExtract = join(libDir, '_extract');
        await pinnedArchive(tmpArchive, url, asset.sha256);

        rmSync(tmpExtract, { recursive: true, force: true });
        mkdirSync(tmpExtract, { recursive: true });
        console.log('[setup:mpv] Extraction de libmpv-2.dll...');
        await unpack7z(tmpArchive, tmpExtract);

        // Find libmpv-2.dll inside extracted directory
        const findDll = (dir) => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const full = join(dir, entry.name);
                if (entry.isDirectory()) {
                    const found = findDll(full);
                    if (found) return found;
                } else if (entry.name.toLowerCase() === 'libmpv-2.dll') {
                    return full;
                }
            }
            return null;
        };

        const found = findDll(tmpExtract);
        if (!found) throw new Error('libmpv-2.dll introuvable dans l’archive extraite');
        copyFileSync(found, targetDll);
        rmSync(tmpArchive, { force: true });
        rmSync(tmpExtract, { recursive: true, force: true });
        const licence = libmpvLicenceOf(targetDll);
        if (licence !== 'lgpl') {
            rmSync(targetDll, { force: true });
            throw new Error(`${asset.asset} n'est pas une version LGPL de mpv (${licence}) : DLL retirée`);
        }
        writeLibmpvNotices(libDir, { release: WINDOWS.release, asset: asset.asset, url });

        console.log(`[setup:mpv] Terminé ! libmpv-2.dll (${(statSync(targetDll).size / 1048576).toFixed(1)} Mo) installé dans src-tauri/lib/libmpv-2.dll`);
    } else if (process.platform === 'darwin') {
        await setupMac();
    } else {
        console.log('[setup:mpv] Linux : installez libmpv via votre gestionnaire de paquets : sudo apt install libmpv-dev');
    }
}

// macOS: no Homebrew needed. IINA ships a universal (arm64 + x86_64) libmpv with all
// its dependencies linked through @rpath; copy them into src-tauri/lib/, which the
// bundle puts in Contents/Resources/lib (bundle.resources) and mpv.rs searches.
async function setupMac() {
    const target = join(libDir, 'libmpv.2.dylib');
    if (existsSync(target) && !process.argv.includes('--force')) {
        console.log(`[setup:mpv] macOS : libmpv déjà présent dans src-tauri/lib/`);
        checkMac();
        return;
    }
    const { execFileSync } = await import('node:child_process');
    const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });

    const dmg = join(libDir, MAC.asset);
    await pinnedArchive(dmg, `https://github.com/iina/iina/releases/download/${MAC.release}/${MAC.asset}`, MAC.sha256);

    const mount = join(libDir, '_iina');
    mkdirSync(mount, { recursive: true });
    run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg]);
    try {
        const frameworks = join(mount, 'IINA.app', 'Contents', 'Frameworks');
        let count = 0;
        for (const name of readdirSync(frameworks)) {
            // The Swift runtime is part of macOS 13+; only libmpv and its own dependencies are needed.
            if (!name.endsWith('.dylib') || name.startsWith('libswift')) continue;
            const dest = join(libDir, name);
            rmSync(dest, { force: true });
            copyFileSync(join(frameworks, name), dest);
            // Dependencies are @rpath/…: resolve them next to the library that loads them.
            try { run('install_name_tool', ['-add_rpath', '@loader_path', dest]); } catch { /* already there */ }
            run('codesign', ['--force', '-s', '-', dest]);
            count++;
        }
        console.log(`[setup:mpv] macOS : ${count} bibliothèques (libmpv d'IINA ${MAC.release}) copiées dans src-tauri/lib/`);
    } finally {
        run('hdiutil', ['detach', mount]);
        rmSync(mount, { recursive: true, force: true });
        rmSync(dmg, { force: true });
    }
    checkMac();
}

// IINA itself is GPL: a GPL libmpv, or a GPL library loaded by it (FFmpeg built with --enable-gpl, libdvdnav…),
// cannot go with Kaona Player's licence. As on Windows, the setup fails (exit code 1); the libraries stay in
// src-tauri/lib/ for a local try, and release-player-macos-build.mjs refuses to build with them.
function checkMac() {
    const result = checkMacLibraries(libDir);
    console.log(describeMacCheck(result).split('\n').map((l) => `[setup:mpv] ${l}`).join('\n'));
    if (!result.ok) throw new Error('libmpv du Mac non distribuable avec Kaona Player (voir ci-dessus) : la release macOS la refusera');
}

main().catch((err) => {
    console.error('[setup:mpv] Erreur :', err.message);
    process.exit(1);
});
