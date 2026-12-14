// Kaona Player: refreshes packages/music-player/ from the Uppwind repository
// (kaonaya-studio/uppwind, folder packages/music-player/), the only source of
// the uppwind-music-player package since 28 Nov. 2026. Its old repository
// (uppwind-music-player) is archived: nothing comes from it any more.
//
//   npm run player:pull                       (node scripts/player-pull.mjs)
//
//   UPPWIND_DIR   a checkout of kaonaya-studio/uppwind; default ../uppwind,
//                 beside this repository.
//                 From a worktree elsewhere, give it:
//                 $env:UPPWIND_DIR = '<path to the uppwind checkout>'; npm run player:pull
//   UPPWIND_REF   the commit to copy; default origin/main. A ref under origin/
//                 is fetched first (git fetch origin <branch>).
//
// This is the README's « git -C ../uppwind archive origin/main
// packages/music-player | tar -x », without tar and with one difference: the
// folder is emptied first, so a file removed upstream goes here too. The
// files are written as the commit holds them (LF). Nothing is written in the
// Uppwind checkout, and its working tree is not read: only its commits.
//
// Refused when packages/music-player/ has changes not committed: the player
// is not changed here (CLAUDE.md, « Le lecteur est une dépendance »); a fix
// goes to kaonaya-studio/uppwind, then comes back by this script.
//
// Then: npm install (the version in package-lock.json), npm run check, and a
// commit « Lecteur : uppwind-music-player <version> (uppwind <commit>) ».

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PREFIX = 'packages/music-player';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uppwind = resolve(process.env.UPPWIND_DIR || join(root, '..', 'uppwind'));
const ref = process.env.UPPWIND_REF || 'origin/main';
const dest = join(root, ...PREFIX.split('/'));

function fail(message) {
    console.error(`player:pull: ${message}`);
    process.exit(1);
}
const git = (dir, args, opts = {}) => execFileSync('git', ['-C', dir, ...args], { maxBuffer: 64 << 20, ...opts });

if (!existsSync(join(uppwind, '.git'))) {
    fail(`no Uppwind checkout in ${uppwind}. Give one: UPPWIND_DIR=<path of kaonaya-studio/uppwind>.`);
}
const dirty = git(root, ['status', '--porcelain', '--', PREFIX], { encoding: 'utf8' }).trim();
if (dirty) {
    fail(`${PREFIX}/ has changes not committed:\n${dirty}\nThe player is not changed here: commit them elsewhere or drop them (git checkout -- ${PREFIX}) first.`);
}

if (ref.startsWith('origin/')) {
    git(uppwind, ['fetch', 'origin', ref.slice('origin/'.length)], { stdio: 'inherit' });
}
const commit = git(uppwind, ['rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8' }).trim();

// -z: one entry per NUL, « <mode> <type> <sha>\t<path> »
const entries = git(uppwind, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', PREFIX], { encoding: 'utf8' })
    .split('\0').filter(Boolean).map((line) => {
        const tab = line.indexOf('\t');
        const [mode, type, sha] = line.slice(0, tab).split(' ');
        return { mode, type, sha, path: line.slice(tab + 1) };
    });
if (!entries.some((e) => e.path === `${PREFIX}/package.json`)) {
    fail(`${PREFIX}/package.json is not in ${ref} (${commit.slice(0, 8)}) of ${uppwind}.`);
}
const odd = entries.filter((e) => e.type !== 'blob' || e.mode === '120000');
if (odd.length) fail(`not a plain file: ${odd.map((e) => e.path).join(', ')}`);

const pkg = JSON.parse(git(uppwind, ['cat-file', 'blob', entries.find((e) => e.path === `${PREFIX}/package.json`).sha], { encoding: 'utf8' }));
if (pkg.name !== 'uppwind-music-player') fail(`${PREFIX}/package.json names « ${pkg.name} », not uppwind-music-player.`);

rmSync(dest, { recursive: true, force: true });
for (const e of entries) {
    const file = join(root, ...e.path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, git(uppwind, ['cat-file', 'blob', e.sha]));
}

console.log(`player:pull: ${PREFIX}/ = uppwind-music-player ${pkg.version}, uppwind ${commit.slice(0, 8)} (${ref}), ${entries.length} files.`);
console.log(`Next: npm install, npm run check, then commit « Lecteur : uppwind-music-player ${pkg.version} (uppwind ${commit.slice(0, 8)}) ».`);
