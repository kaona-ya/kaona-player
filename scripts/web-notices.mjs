// Joint à la version web ce que les applis portent déjà : NOTICE, les notices et les textes de licence, dans
// <sortie>/notices/, avec une page qui les liste (le lien des Réglages, src/app/source-code.js). La liste Rust
// n'y est pas : ce code n'est que dans les applis installées.
//
//   node scripts/web-notices.mjs dist-web      (appelé par npm run build:web)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NPM_LIST, RUST_LIST } from './third-party-lib.mjs';
import { SOURCE_URL, WEB_NOTICES } from '../src/app/source-code.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Le nom dans notices/ → le fichier du dépôt. En .txt : un navigateur l'affiche, il télécharge un fichier sans extension.
export function webNoticeFiles(dir = root) {
    const files = { 'NOTICE.txt': 'NOTICE', 'THIRD-PARTY-NOTICES.txt': 'THIRD-PARTY-NOTICES.md', [NPM_LIST]: NPM_LIST };
    for (const f of fs.readdirSync(path.join(dir, 'licenses')).sort()) {
        if (`licenses/${f}` !== RUST_LIST) files[`licenses/${f}`] = `licenses/${f}`;
    }
    return files;
}

export function webNoticesPage(names) {
    const link = (href, text = href) => `<a href="${href}">${text}</a>`;
    return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Kaona Player : licences</title>
</head>
<body>
<h1>Kaona Player</h1>
<p>© 2026 Lucas Moreau (Kaonaya). Logiciel libre sous ${link('licenses/GPL-3.0.txt', 'licence GNU GPL 3')}, sans aucune garantie. ${link(SOURCE_URL, 'Code source')}.</p>
<p lang="en">Free software under the ${link('licenses/GPL-3.0.txt', 'GNU GPL 3')}, without any warranty. ${link(SOURCE_URL, 'Source code')}.</p>
<h2>Bibliothèques et licences / <span lang="en">Libraries and licenses</span></h2>
<ul>
${names.map((n) => `<li>${link(n)}</li>`).join('\n')}
</ul>
</body>
</html>
`;
}

export function writeWebNotices(out) {
    const files = webNoticeFiles();
    const at = path.join(out, path.dirname(WEB_NOTICES));
    for (const [name, rel] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(at, name)), { recursive: true });
        fs.copyFileSync(path.join(root, rel), path.join(at, name));
    }
    fs.writeFileSync(path.join(out, WEB_NOTICES), webNoticesPage(Object.keys(files)));
    return Object.keys(files).length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const out = process.argv[2] && path.resolve(root, process.argv[2]);
    if (!out || !fs.existsSync(path.join(out, 'index.html'))) {
        console.error('usage : node scripts/web-notices.mjs <dossier de la version web construite>');
        process.exit(1);
    }
    console.log(`${path.relative(root, out)}/${path.dirname(WEB_NOTICES)} : ${writeWebNotices(out)} textes`);
}
