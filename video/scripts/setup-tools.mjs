#!/usr/bin/env node
// Les outils de l'Atelier (atelier.js), livrés avec l'app dans src-tauri/lib/ (une ressource du build,
// `lib/*`), comme libmpv : seulement les fichiers officiels de leurs auteurs, à une version et une
// empreinte SHA-256 notées ici. Une archive qui n'a pas l'empreinte attendue est refusée.
//
//   node scripts/setup-tools.mjs            (npm run setup:tools)
//   node scripts/setup-tools.mjs --force    (retélécharge même si l'outil est là)
//
// Windows seulement pour l'instant : sur le Mac et sous Linux, scan.rs cherche l'outil installé
// (Homebrew, apt), puis ffprobe, puis son propre lecteur.
//
// Ce qui est écrit dans src-tauri/lib/ (pas dans git) :
//   - mediainfo.exe : MediaInfo CLI (MediaArea, licence BSD 2 clauses) ;
//   - mediainfo-LICENSE.txt : sa licence, qui doit accompagner le binaire ;
//   - TOOLS.txt : ce qui a été posé, avec version, adresse et empreinte.
// Kaona Player les reprend de là (kaona-app, scripts/vendor-video.mjs).

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import _7z from '7zip-min';

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const libDir = join(rootDir, 'src-tauri', 'lib');

/** Les outils, par plateforme (fetch-tool-sources.mjs y lit aussi les sources à joindre). `files` : ce qu'on prend dans l'archive → son nom dans lib/. */
export const TOOLS = {
    win32: [
        {
            name: 'MediaInfo',
            version: '26.10',
            license: 'BSD-2-Clause',
            home: 'https://mediaarea.net/fr/MediaInfo',
            url: 'https://mediaarea.net/download/binary/mediainfo/26.10/MediaInfo_CLI_26.10_Windows_x64.zip',
            sha256: '4cc94bd272903914c04f4f9a9f53a6c94b5ea6c6454cf738d29fa182c41e8a29',
            files: { 'MediaInfo.exe': 'mediainfo.exe', LICENSE: 'mediainfo-LICENSE.txt' },
            check: 'mediainfo.exe',
        },
        {
            // « Assembler un film » (atelier.rs). GPL-2 : la licence à côté, les sources de cette version
            // nommées dans TOOLS.txt et dans « À propos ». Le .7z portable officiel : mkvmerge.exe y marche seul.
            name: 'MKVToolNix (mkvmerge)',
            version: '99.0',
            license: 'GPL-2.0',
            home: 'https://mkvtoolnix.download',
            source: 'https://mkvtoolnix.download/sources/mkvtoolnix-99.0.tar.xz',
            // L'empreinte de l'archive des sources, notée après l'avoir vérifiée (signature GPG de l'auteur,
            // mkvtoolnix-99.0.tar.xz.sig) : fetch-tool-sources.mjs refuse de la joindre tant qu'elle est vide.
            sourceSha256: '',
            url: 'https://mkvtoolnix.download/windows/releases/99.0/mkvtoolnix-64-bit-99.0.7z',
            sha256: 'b63eeabb46cecc6aee895f86156b373becd0effd54b804b46adcd286dd372a21',
            files: { 'mkvtoolnix/mkvmerge.exe': 'mkvmerge.exe', 'mkvtoolnix/doc/COPYING.txt': 'mkvtoolnix-COPYING.txt' },
            check: 'mkvmerge.exe',
        },
    ],
};

const unpack = (archive, dest) => new Promise((resolve, reject) => _7z.unpack(archive, dest, (err) => (err ? reject(err) : resolve())));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function setup(tool, force) {
    const target = join(libDir, tool.check);
    const stamp = join(libDir, `${tool.check}.version`);
    if (!force && existsSync(target) && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === `${tool.version} ${tool.sha256}`) {
        console.log(`[setup:tools] ${tool.name} ${tool.version} déjà là (${(statSync(target).size / 1048576).toFixed(1)} Mo)`);
        return;
    }
    console.log(`[setup:tools] Téléchargement de ${tool.name} ${tool.version}…`);
    const res = await fetch(tool.url, { headers: { 'User-Agent': 'Kaona-Setup' } });
    if (!res.ok) throw new Error(`${tool.name} : téléchargement refusé (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = sha256(buf);
    if (got !== tool.sha256) throw new Error(`${tool.name} : empreinte inattendue (${got}), archive refusée`);

    const tmp = join(libDir, `_${tool.check}`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    const archive = join(tmp, tool.url.split('/').pop());
    writeFileSync(archive, buf);
    try {
        await unpack(archive, join(tmp, 'x'));
        for (const [from, to] of Object.entries(tool.files)) {
            const src = join(tmp, 'x', from);
            if (!existsSync(src)) throw new Error(`${tool.name} : ${from} absent de l'archive`);
            copyFileSync(src, join(libDir, to));
        }
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
    writeFileSync(stamp, `${tool.version} ${tool.sha256}\n`);
    console.log(`[setup:tools] ${tool.name} ${tool.version} posé dans src-tauri/lib/ (${Object.values(tool.files).join(', ')})`);
}

async function main() {
    const tools = TOOLS[process.platform] || [];
    if (!tools.length) {
        console.log(`[setup:tools] Rien à livrer sur ${process.platform} : l'Atelier prend les outils installés.`);
        return;
    }
    mkdirSync(libDir, { recursive: true });
    const force = process.argv.includes('--force');
    for (const tool of tools) await setup(tool, force);
    writeFileSync(
        join(libDir, 'TOOLS.txt'),
        tools.map((t) => `${t.name} ${t.version} · ${t.license} · ${t.home}\n  ${t.url}\n  sha256 ${t.sha256}${t.source ? `\n  sources ${t.source}` : ''}`).join('\n') + '\n'
    );
}

// Lancé, pas importé (fetch-tool-sources.mjs n'y lit que TOOLS).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((err) => {
        console.error('[setup:tools] Erreur :', err.message);
        process.exit(1);
    });
}
