// Le numéro de version de Kaona Video, changé partout d'un coup (la garde de publication exige le même
// numéro dans package.json, tauri.conf.json, Cargo.toml et Cargo.lock).
//   node scripts/set-version.mjs 0.3.29

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next || '')) {
    console.error('Usage : node scripts/set-version.mjs X.Y.Z');
    process.exit(1);
}
const edit = (rel, fn) => {
    const file = path.join(root, rel);
    const before = fs.readFileSync(file, 'utf8');
    const after = fn(before);
    if (after === before) throw new Error(`${rel} : numéro introuvable`);
    fs.writeFileSync(file, after);
};
edit('package.json', (t) => t.replace(/("version":\s*")[^"]+(")/, `$1${next}$2`));
edit('src-tauri/tauri.conf.json', (t) => t.replace(/("version":\s*")[^"]+(")/, `$1${next}$2`));
edit('src-tauri/Cargo.toml', (t) => t.replace(/^(version\s*=\s*")[^"]+(")/m, `$1${next}$2`));
edit('src-tauri/Cargo.lock', (t) => t.replace(/(name = "kaona-video"\r?\nversion = ")[^"]+(")/, `$1${next}$2`));
console.log(`✓ Kaona Video ${next} (package.json, tauri.conf.json, Cargo.toml, Cargo.lock)`);
