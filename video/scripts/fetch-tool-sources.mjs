#!/usr/bin/env node
// Les sources des outils sous GPL livrés avec l'app (mkvmerge, GPL-2.0) : la GPL demande que le code source
// accompagne le binaire. Ce script pose l'archive des sources de la version livrée, à l'empreinte notée dans
// setup-tools.mjs (`sourceSha256`), dans un dossier à joindre à la release, à côté de l'installateur.
//
//   node video/scripts/fetch-tool-sources.mjs                    livraison/sources/ de Kaolu Player
//   node video/scripts/fetch-tool-sources.mjs --out <dossier>
//   node video/scripts/fetch-tool-sources.mjs --hash             télécharge une archive sans empreinte notée,
//                                                                en .unverified, et affiche son empreinte
//
// Une archive sans empreinte notée n'est jamais posée : vérifier d'abord la signature de l'auteur (pour
// MKVToolNix : <archive>.sig, clé publiée sur mkvtoolnix.download), puis noter l'empreinte dans setup-tools.mjs.
// Codes de sortie : 0 tout est posé, 3 une empreinte n'est pas encore notée, 1 une autre erreur.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from './setup-tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const at = argv.indexOf('--out');
const out = at >= 0 && argv[at + 1] ? resolve(argv[at + 1]) : resolve(here, '..', '..', 'livraison', 'sources');
const hashOnly = argv.includes('--hash');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Les outils qui demandent leurs sources, toutes plateformes confondues, une fois chacun. */
export function toolsWithSources(tools = TOOLS) {
    const seen = new Map();
    for (const list of Object.values(tools)) for (const t of list) if (t.source && !seen.has(t.source)) seen.set(t.source, t);
    return [...seen.values()];
}

async function fetchOne(tool) {
    const name = tool.source.split('/').pop();
    const target = join(out, name);
    if (!tool.sourceSha256) {
        if (!hashOnly) {
            console.warn(`[sources] ${tool.name} ${tool.version} : empreinte des sources non notée (sourceSha256 dans setup-tools.mjs) ; « --hash » pour la calculer`);
            return 'unpinned';
        }
        const res = await fetch(tool.source, { headers: { 'User-Agent': 'Kaona-Setup' } });
        if (!res.ok) throw new Error(`${tool.name} : sources refusées (${res.status})`);
        const buf = Buffer.from(await res.arrayBuffer());
        writeFileSync(`${target}.unverified`, buf);
        console.log(`[sources] ${name}.unverified : sha256 ${sha256(buf)} (vérifier la signature de l'auteur avant de noter cette empreinte)`);
        return false;
    }
    if (existsSync(target) && sha256(readFileSync(target)) === tool.sourceSha256) {
        console.log(`[sources] ${name} déjà là`);
        return true;
    }
    console.log(`[sources] Téléchargement de ${name}…`);
    const res = await fetch(tool.source, { headers: { 'User-Agent': 'Kaona-Setup' } });
    if (!res.ok) throw new Error(`${tool.name} : sources refusées (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = sha256(buf);
    if (got !== tool.sourceSha256) throw new Error(`${name} : empreinte inattendue (${got}), archive refusée`);
    writeFileSync(`${target}.part`, buf);
    rmSync(target, { force: true });
    renameSync(`${target}.part`, target);
    console.log(`[sources] ${name} posé dans ${out}`);
    return true;
}

async function main() {
    const tools = toolsWithSources();
    if (!tools.length) return;
    mkdirSync(out, { recursive: true });
    const results = [];
    for (const tool of tools) results.push(await fetchOne(tool));
    if (results.includes('unpinned')) process.exit(3);
    if (results.includes(false)) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((err) => {
        console.error('[sources] Erreur :', err.message);
        process.exit(1);
    });
}
