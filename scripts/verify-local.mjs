// Les contrôles à lancer sur sa machine avant d'ouvrir ou de mettre à jour une pull request.
//   npm run verify              tout
//   npm run verify -- --rapide  les secrets seulement
//
// Secrets (gitleaks) : le dernier commit en entier, les commits absents d'origin/main et ce qui est
// indexé. gitleaks absent est un échec : un contrôle sauté ne doit pas passer pour un contrôle réussi.
// Les étapes de CHAINES tournent en même temps ; dans une chaîne, l'une après l'autre.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutPublishSecrets } from './publish-target.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rapide = process.argv.includes('--rapide');

const CHAINES = [
    [['tests du lecteur', 'npm run check']],
    [['tests de Kaolu Player', 'npm run check:player']],
    [['tests de l’onglet Vidéo', 'npm run check:video']],
];

// Les tests lancent le code des paquets npm : ni clé ni jeton de publication pour eux.
// Un guillemet orphelin dans le PATH de Windows empêche cmd.exe de trouver node.
const env = withoutPublishSecrets(process.env);
for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') env[k] = env[k].replace(/"/g, '');

const git = (...args) => spawnSync('git', args, { cwd: racine, env, encoding: 'utf8' });

function lancer(nom, commande, args, { cwd = racine, shell = false, refuse = null } = {}) {
    return new Promise((fini) => {
        const debut = Date.now();
        let sortie = '';
        const p = spawn(commande, args, { cwd, env, shell });
        p.stdout.on('data', (d) => { sortie += d; });
        p.stderr.on('data', (d) => { sortie += d; });
        const dire = (ok) => {
            console.log(`${ok ? '  ok    ' : '  ÉCHEC '}${nom} (${Math.round((Date.now() - debut) / 1000)} s)`);
            fini({ nom, ok, sortie });
        };
        p.on('error', (e) => { sortie += e.message; dire(false); });
        p.on('close', (code) => dire(code === 0 && !(refuse && refuse.test(sortie))));
    });
}

async function secrets() {
    const nom = 'secrets (gitleaks)';
    const bin = env.GITLEAKS || 'gitleaks';
    if (spawnSync(bin, ['version'], { env }).status !== 0) {
        console.log(`  ÉCHEC ${nom}`);
        return [{ nom, ok: false, sortie: 'gitleaks est introuvable. Installation : https://github.com/gitleaks/gitleaks#installing\n(ou son chemin dans la variable GITLEAKS)' }];
    }
    const commun = ['--redact', '--no-banner', '--no-color', '--verbose', '--config', path.join(racine, '.gitleaks.toml')];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-local-'));
    try {
        // Le dernier commit, pas le dossier : ni node_modules ni les fichiers ignorés par git.
        const archive = git('archive', '--format=tar', '-o', path.join(tmp, 'arbre.tar'), 'HEAD');
        fs.mkdirSync(path.join(tmp, 'arbre'));
        const tar = archive.status === 0 ? spawnSync('tar', ['-xf', '../arbre.tar'], { cwd: path.join(tmp, 'arbre'), env }) : archive;
        if (tar.status !== 0) return [{ nom, ok: false, sortie: `Archive du dernier commit impossible. ${archive.stderr || ''}${tar.stderr || ''}` }];
        const etapes = [lancer('secrets : dernier commit', bin, ['dir', '.', ...commun], { cwd: path.join(tmp, 'arbre') })];
        if (git('rev-parse', '--verify', '-q', 'origin/main').status === 0) {
            etapes.push(lancer('secrets : commits absents d’origin/main', bin, ['git', '.', ...commun, '--log-opts=origin/main..HEAD']));
        } else {
            etapes.push(Promise.resolve({ nom: 'secrets : commits', ok: false, sortie: 'origin/main est inconnu : lancer « git fetch origin ».' }));
        }
        etapes.push(lancer('secrets : fichiers indexés', bin, ['git', '.', ...commun, '--staged']));
        return await Promise.all(etapes);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

async function chaine(etapes) {
    const faits = [];
    for (const [nom, commande, options] of etapes) {
        const r = await lancer(nom, commande, [], { shell: true, ...options, cwd: path.join(racine, (options && options.cwd) || '.') });
        faits.push(r);
        if (!r.ok) break;
    }
    return faits;
}

if (git('status', '--porcelain').stdout.trim()) console.log('Attention : des changements ne sont pas commités. Les tests les voient, le contrôle des secrets seulement s’ils sont indexés.\n');

const resultats = (await Promise.all([secrets(), ...(rapide ? [] : CHAINES.map(chaine))])).flat();
const rates = resultats.filter((r) => !r.ok);
for (const r of rates) console.log(`\n----- ${r.nom}\n${r.sortie.trim().split('\n').slice(-60).join('\n')}`);
console.log(rates.length ? `\n${rates.length} contrôle(s) en échec.` : `\nTout passe (${resultats.length} contrôles).`);
process.exit(rates.length ? 1 : 0);
