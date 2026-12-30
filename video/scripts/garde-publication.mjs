// La garde de publication : avant d'envoyer une version de Kaona Video aux appareils de la famille,
// on vérifie qu'on publie bien un commit propre et testé.
//  - le dossier ne contient aucun fichier modifié ou nouveau (hors a-lire/ et docs/, qui ne sont pas
//    dans l'appli) : rien d'une autre session ou d'un essai en cours ne part avec la version ;
//  - on est sur kaona-player (depuis le 28 nov., Kaona Video est le dossier video/ de Kaolu Player ;
//    ces publications de l'appli Video seule ne servent plus qu'à la dernière version « passerelle ») ;
//  - le même numéro de version est écrit partout (package.json, tauri.conf.json, Cargo.toml) ;
//  - les vérifications passent (scripts/check.mjs).
// Elle affiche le commit publié. Après la publication, `tagRelease` pose l'étiquette video-vX.Y.Z.
// En cas de besoin réel (jamais pour contourner un test) : KAONA_SANS_GARDE=1.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withoutPublishSecrets } from '../../scripts/publish-target.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = withoutPublishSecrets(process.env);
const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8', env });

// Ce qui peut traîner dans le dossier sans entrer dans l'appli publiée.
const IGNORED = [/^a-lire\//, /^docs\//];

export function versions() {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
    const cargo = (fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8').match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
    return { pkg, conf, cargo };
}

export function guard({ label = 'Kaona Video' } = {}) {
    const fail = (msg) => {
        console.error(`✗ Garde de publication : ${msg}`);
        console.error('  (rien n’a été compilé ni envoyé)');
        process.exit(1);
    };
    if (process.env.KAONA_SANS_GARDE === '1') {
        console.warn('⚠ Garde de publication sautée (KAONA_SANS_GARDE=1)');
        return;
    }
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
    if (branch !== 'kaona-player') fail(`on est sur la branche « ${branch} », pas sur kaona-player`);

    // Les chemins de `git status` partent de la racine du dépôt (Kaolu Player) : on retire video/.
    const prefix = git('rev-parse', '--show-prefix').stdout.trim();
    const status = git('status', '--porcelain', '--untracked-files=all', '--', '.').stdout.split('\n').filter(Boolean);
    const dirty = status
        .map((l) => l.slice(3).replace(/^"|"$/g, ''))
        .map((f) => (prefix && f.startsWith(prefix) ? f.slice(prefix.length) : f))
        .filter((f) => !IGNORED.some((re) => re.test(f)));
    if (dirty.length) {
        fail(`le dossier n’est pas propre, ${dirty.length} fichier(s) modifié(s) ou nouveau(x) :\n  ${dirty.slice(0, 12).join('\n  ')}${dirty.length > 12 ? '\n  …' : ''}\n  Commitez-les ou rangez-les (git stash, autre branche) avant de publier.`);
    }

    const v = versions();
    if (!v.pkg || v.pkg !== v.conf || v.pkg !== v.cargo) {
        fail(`numéros de version différents : package.json ${v.pkg}, tauri.conf.json ${v.conf}, Cargo.toml ${v.cargo}`);
    }

    const check = spawnSync(process.execPath, [path.join(root, 'scripts/check.mjs')], { cwd: root, encoding: 'utf8', env });
    if (check.status !== 0) {
        const tail = `${check.stdout || ''}\n${check.stderr || ''}`.trim().split('\n').slice(-8).join('\n  ');
        fail(`les vérifications (scripts/check.mjs) échouent :\n  ${tail}`);
    }

    const commit = git('log', '-1', '--format=%h %s').stdout.trim();
    console.log(`✓ Garde de publication : ${label} ${v.pkg}, commit ${commit}, vérifications passées`);
}

/** Après une publication réussie : l'étiquette video-vX.Y.Z sur le commit publié (locale). */
export function tagRelease() {
    const { pkg } = versions();
    const tag = `video-v${pkg}`;
    if (git('rev-parse', '-q', '--verify', `refs/tags/${tag}`).status === 0) return;
    const r = git('tag', '-a', tag, '-m', `Kaona Video ${pkg}`);
    if (r.status === 0) console.log(`✓ Étiquette ${tag} posée`);
}
