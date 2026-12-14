#!/usr/bin/env node
// Downloads the latest libmpv-2.dll (with libplacebo, libdovi Dolby Vision P5/P7/P8,
// Vulkan and D3D11) into src-tauri/lib/ on Windows, or verifies Homebrew mpv on macOS.

import { existsSync, mkdirSync, rmSync, statSync, copyFileSync, readdirSync } from 'node:fs';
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
            return;
        }

        console.log('[setup:mpv] Recherche de la dernière build Windows de libmpv (Dolby Vision / libplacebo / gpu-next)...');
        const res = await fetch('https://api.github.com/repos/zhongfly/mpv-winbuild/releases/latest', {
            headers: {
                'Accept': 'application/vnd.github+json',
                'User-Agent': 'Kaona-Video-Setup',
            },
        });
        if (!res.ok) throw new Error(`GitHub API error: ${res.status}`);
        const release = await res.json();
        const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
        // Only the LGPL build: the other one is GPL, which cannot go with Kaona Player's licence.
        const asset = (release.assets || []).find((a) => a.name.startsWith(`mpv-dev-lgpl-${arch}-2`));
        if (!asset) throw new Error(`Aucune archive mpv-dev-lgpl trouvée pour ${arch}`);

        const tmpArchive = join(libDir, asset.name);
        const tmpExtract = join(libDir, '_extract');
        if (!existsSync(tmpArchive) || statSync(tmpArchive).size < 1_000_000) {
            console.log(`[setup:mpv] Téléchargement de ${asset.name} (${(asset.size / 1048576).toFixed(1)} Mo)...`);
            const dl = await fetch(asset.browser_download_url, {
                headers: { 'User-Agent': 'Kaona-Video-Setup' },
            });
            if (!dl.ok) throw new Error(`Échec du téléchargement: ${dl.status}`);
            const buf = Buffer.from(await dl.arrayBuffer());
            await writeFile(tmpArchive, buf);
        } else {
            console.log(`[setup:mpv] Archive ${asset.name} déjà présente.`);
        }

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
            throw new Error(`${asset.name} n'est pas une version LGPL de mpv (${licence}) : DLL retirée`);
        }
        writeLibmpvNotices(libDir, { release: release.tag_name, asset: asset.name, url: asset.browser_download_url });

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

    const res = await fetch('https://api.github.com/repos/iina/iina/releases/latest', {
        headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'Kaona-Video-Setup' },
    });
    if (!res.ok) throw new Error(`GitHub API error: ${res.status}`);
    const release = await res.json();
    const asset = (release.assets || []).find((a) => a.name.endsWith('.dmg'));
    if (!asset) throw new Error('Aucune image disque IINA trouvée');

    const dmg = join(libDir, asset.name);
    if (!existsSync(dmg) || statSync(dmg).size !== asset.size) {
        console.log(`[setup:mpv] Téléchargement de ${asset.name} (${(asset.size / 1048576).toFixed(1)} Mo)...`);
        const dl = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'Kaona-Video-Setup' } });
        if (!dl.ok) throw new Error(`Échec du téléchargement: ${dl.status}`);
        await writeFile(dmg, Buffer.from(await dl.arrayBuffer()));
    }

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
        console.log(`[setup:mpv] macOS : ${count} bibliothèques (libmpv d'IINA ${release.tag_name}) copiées dans src-tauri/lib/`);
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
