// La passerelle vers Kaolu Player (src/app/passerelle.js, 28 nov. 2026) : elle ne paraît que dans
// l'appli Kaona Video publiée par ses propres scripts, jamais dans le cadre Vidéo de Kaolu Player.
// Importé par check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// main.js : le drapeau de build ET l'absence du cadre de Kaolu Player, puis un import à la demande
// (le module n'entre pas dans le build de Kaolu Player, où la condition est fausse d'avance).
const main = read('src/main.js');
assert.match(main, /if \(import\.meta\.env\.VITE_KAONA_PASSERELLE === '1' && document\.documentElement\.dataset\.inPlayer !== '1'\) \{\s*import\('\.\/app\/passerelle\.js'\)/, 'main.js : la passerelle derrière VITE_KAONA_PASSERELLE et data-in-player');
assert.equal((main.match(/passerelle/g) || []).length >= 1 && !/^import .*passerelle/m.test(main), true, 'main.js : jamais importée d’office');

// passerelle.js : deuxième garde, et les seules adresses qu'elle ouvre.
const pass = read('src/app/passerelle.js');
assert.match(pass, /if \(document\.documentElement\.dataset\.inPlayer === '1'\) return null;/, 'passerelle.js : rien dans Kaolu Player');
assert.match(pass, /PLAYER_PAGE = String\(\(import\.meta\.env && import\.meta\.env\.VITE_PLAYER_PAGE_URL\) \|\| ''\)/);
assert.match(pass, /WINDOWS_APPS = 'ms-settings:appsfeatures'/);
for (const cmd of ['kaona_player_installed', 'kaona_player_open']) assert.ok(pass.includes(`'${cmd}'`), `passerelle.js appelle ${cmd}`);

// Le drapeau n'est posé que par les trois scripts de publication de l'appli Video seule.
for (const script of ['release-desktop.mjs', 'release-android.mjs', 'release-macos.mjs']) {
    assert.ok(read(`scripts/${script}`).includes('VITE_KAONA_PASSERELLE'), `${script} construit la passerelle`);
}
for (const file of fs.readdirSync(path.join(root, 'scripts'))) {
    if (!file.endsWith('.mjs') || ['release-desktop.mjs', 'release-android.mjs', 'release-macos.mjs', 'check-passerelle.mjs'].includes(file)) continue;
    assert.ok(!read(`scripts/${file}`).includes('VITE_KAONA_PASSERELLE'), `${file} ne pose pas le drapeau`);
}

// Kaolu Player ne transmet aucune variable VITE_* à ses builds (dossier parent : la racine de Kaolu Player).
const playerBuild = path.join(root, '..', 'scripts', 'build-player.mjs');
if (fs.existsSync(playerBuild)) {
    assert.match(fs.readFileSync(playerBuild, 'utf8'), /\/\^\(VITE_\|TAURI_ENV_\)\/i\.test\(key\)\) \{ dropped\.push\(key\); delete env\[key\]; \}/, 'build-player.mjs retire les VITE_*');
}

// Les commandes natives, déclarées ; la seule adresse non web permise est la page des applications de Windows.
const lib = read('src-tauri/src/lib.rs');
assert.match(lib, /passerelle::kaona_player_installed,\s*passerelle::kaona_player_open,/, 'lib.rs : les deux commandes');
assert.match(lib, /\("Kaolu Player", "kaolu-player\.exe"\), \("Kao Player", "kao-player\.exe"\), \("Kaona Player", "kaona-player\.exe"\)/, 'lib.rs : Kaolu Player pour Windows');
const caps = JSON.parse(read('src-tauri/capabilities/default.json'));
const opener = caps.permissions.find((p) => typeof p === 'object' && p.identifier === 'opener:allow-open-url');
assert.deepEqual(opener.allow.map((a) => a.url).sort(), ['http://*', 'https://*', 'ms-settings:appsfeatures']);

console.log('✓ Passerelle : seulement dans l’appli Video publiée (VITE_KAONA_PASSERELLE, jamais data-in-player), ouvrir / télécharger Kaolu Player, désinstaller');
