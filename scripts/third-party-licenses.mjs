// Écrit licenses/THIRD-PARTY-npm.txt et licenses/THIRD-PARTY-rust.txt : nom, version, licence, auteur et texte
// de chaque bibliothèque livrée avec les applis, les textes identiques une seule fois. licenses/ part déjà avec
// toutes les applis. À relancer après tout changement d'un fichier lock ; check-notices.mjs le rappelle.
//
//   npm ci && npm ci --prefix video && node scripts/third-party-licenses.mjs      (Rust installé)

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NPM_LIST, RUST_LIST, EMBEDDED, NPM_LOCKS, CARGO_LOCKS, npmExpected, rustExpected, gplCompatible } from './third-party-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const clean = (text) => text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

// LICENSE, LICENCE, COPYING, NOTICE, COPYRIGHT, UNLICENSE… en fichier ou en dossier ; ni code ni métadonnées.
const LICENSE_FILE = /^(licen[cs]e|copying|notice|copyright|patents|unlicense)/i;
const NOT_A_TEXT = /\.(c?js|mjs|ts|rs|json|toml|map|spdx)$/i;
function licenseTexts(dir, inside = false) {
    return fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => (inside || LICENSE_FILE.test(e.name)) && !NOT_A_TEXT.test(e.name))
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .flatMap((e) => (e.isDirectory() ? licenseTexts(path.join(dir, e.name), true) : [clean(fs.readFileSync(path.join(dir, e.name), 'utf8'))]))
        .filter(Boolean);
}

// Les mentions de droits écrites dans un fichier livré (code repris d'un autre projet, ou paquet sans LICENSE).
const NOTICE_COMMENT = /copyright\b.*\d{4}|\(c\)\s*\d{4}|©|all rights reserved|permission is hereby granted/i;
function sourceNotices(file) {
    if (!file || !fs.existsSync(file)) return [];
    const found = [];
    for (const [comment] of fs.readFileSync(file, 'utf8').matchAll(/\/\*[\s\S]*?\*\/|(?:^[ \t]*\/\/.*(?:\r?\n|$))+/gm)) {
        const text = clean(comment.replace(/^\/\*+!?|\*+\/$/g, '').replace(/^[ \t]*(\*|\/\/) ?/gm, ''));
        if (NOTICE_COMMENT.test(text)) found.push(text);
    }
    return [...new Set(found)];
}

const MIT = `MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of
the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.`;

const BSD3 = `Redistribution and use in source and binary forms, with or without modification, are permitted provided that
the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the
   following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the
   following disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote
   products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED
WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR
OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

// Un paquet sans fichier de licence : le texte type d'une des licences qu'il annonce, et on le dit.
function standardText(licence) {
    const ids = licence.split(/[\s()/]+/);
    if (ids.includes('MIT')) return MIT;
    if (ids.includes('Apache-2.0')) return clean(read('licenses/Apache-2.0.txt'));
    if (ids.includes('MPL-2.0')) return clean(read('licenses/MPL-2.0.txt'));
    if (ids.includes('BSD-3-Clause')) return BSD3;
    throw new Error(`Pas de texte type pour la licence « ${licence} »`);
}

const noEmail = (name) => String(name || '').replace(/\s*<[^>]*>/g, '').replace(/\s*\S+@\S+/g, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/[|\r\n]+/g, ' ').trim();

function library({ name, version, licence, authors, source, texts, notices = [], bundledIn }) {
    if (!licence) throw new Error(`${name} ${version} : licence non déclarée`);
    if (!gplCompatible(licence)) throw new Error(`${name} ${version} : licence ${licence} non reconnue comme compatible avec la GPL 3`);
    const standard = !texts.length;
    return {
        name, version, licence, bundledIn,
        authors: authors.map(noEmail).filter(Boolean).join(', ') || 'non indiqué',
        source: String(source || '').replace(/^git\+/, '').replace(/\.git$/, ''),
        standard,
        texts: [...(standard ? [standardText(licence)] : texts), ...notices],
    };
}

function npmPackage(dir) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    let licence = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
    const texts = licenseTexts(dir);
    const main = pkg.module || pkg.main;
    const notices = sourceNotices(main && path.join(dir, main)).filter((n) => !texts.some((t) => t.includes(n)));
    const people = [pkg.author, ...(pkg.contributors || [])].map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean);
    // Sans auteur dans package.json : la mention du fichier LICENSE.spdx du paquet (les plugins Tauri).
    const spdx = path.join(dir, 'LICENSE.spdx');
    if (!people.length && fs.existsSync(spdx)) people.push(...[/^PackageCopyrightText: (.+)$/m.exec(fs.readFileSync(spdx, 'utf8'))?.[1]].filter(Boolean));
    return library({
        name: pkg.name, version: pkg.version, licence, authors: people,
        source: pkg.homepage || pkg.repository?.url || pkg.repository, texts, notices,
    });
}

function npmLibraries() {
    const found = new Map();
    for (const rel of NPM_LOCKS) {
        const base = path.join(root, path.dirname(rel));
        for (const [key, p] of Object.entries(JSON.parse(read(rel)).packages)) {
            if (!key.includes('node_modules/') || p.dev || p.link) continue;
            const dir = path.join(base, key);
            if (!fs.existsSync(dir)) {
                if (p.optional) throw new Error(`${key} : paquet optionnel non installé, sa licence ne peut pas être lue`);
                throw new Error(`${key} : non installé, lancer npm ci dans ${path.dirname(rel)}`);
            }
            const lib = npmPackage(dir);
            if (lib.version !== p.version) throw new Error(`${key} : ${lib.version} installé, ${p.version} attendu, lancer npm ci`);
            found.set(`${lib.name} ${lib.version}`, lib);
        }
    }
    // Les bibliothèques recopiées dans les fichiers d'un paquet, absentes des fichiers lock.
    const dir = path.dirname(EMBEDDED);
    for (const [parent, entry] of Object.entries(JSON.parse(read(EMBEDDED)))) {
        if (!found.has(`${parent} ${entry.version}`)) throw new Error(`${EMBEDDED} : ${parent} ${entry.version} n'est pas installé, revoir ce qu'il regroupe`);
        for (const e of entry.packages) {
            found.set(`${e.name} ${e.version}`, library({
                name: e.name, version: e.version, licence: e.license, authors: [e.author], source: '',
                texts: licenseTexts(path.join(root, dir, e.dir)), bundledIn: parent,
            }));
        }
    }
    return found;
}

function rustLibraries() {
    const found = new Map();
    for (const rel of CARGO_LOCKS) {
        const out = execFileSync('cargo', ['metadata', '--locked', '--format-version', '1', '--manifest-path', path.join(root, path.dirname(rel), 'Cargo.toml')], { maxBuffer: 1 << 28 });
        for (const p of JSON.parse(out).packages) {
            if (!p.source) continue;
            const dir = path.dirname(p.manifest_path);
            const texts = licenseTexts(dir);
            if (p.license_file && !texts.length) texts.push(clean(fs.readFileSync(path.join(dir, p.license_file), 'utf8')));
            found.set(`${p.name} ${p.version}`, library({ name: p.name, version: p.version, licence: p.license, authors: p.authors, source: p.repository || p.homepage, texts }));
        }
    }
    // Sans auteur déclaré : ceux des autres crates du même dépôt de sources, et on le dit.
    for (const lib of found.values()) {
        if (lib.authors !== 'non indiqué' || !lib.source) continue;
        const siblings = [...found.values()].filter((o) => o.source === lib.source && o.authors !== 'non indiqué' && !o.authors.startsWith('du même dépôt'));
        const names = [...new Set(siblings.flatMap((o) => o.authors.split(', ')))];
        if (names.length) lib.authors = `du même dépôt : ${names.join(', ')}`;
    }
    return found;
}

function render(kind, libraries) {
    const sorted = [...libraries.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));
    const texts = new Map(); // texte sans ses blancs → { number, text }
    const numbers = (lib) => [...new Set(lib.texts.map((text) => {
        const key = text.replace(/\s+/g, ' ');
        if (!texts.has(key)) texts.set(key, { number: texts.size + 1, text });
        return texts.get(key).number;
    }))];
    const index = sorted.map((lib) => {
        const notes = [lib.bundledIn && `recopié dans ${lib.bundledIn}`, lib.standard && 'aucun fichier de licence dans le paquet : texte type'].filter(Boolean);
        return `- ${lib.name} ${lib.version} | ${lib.licence} | Auteurs : ${lib.authors}${lib.source ? ` | ${lib.source}` : ''} | Texte : ${numbers(lib).map((n) => `[${n}]`).join(' ')}${notes.length ? ` | ${notes.join(' ; ')}` : ''}`;
    });
    const rule = '='.repeat(78);
    return [
        `Kaona : bibliothèques ${kind} livrées avec les applications / ${kind} libraries shipped with the applications`,
        `Généré par scripts/third-party-licenses.mjs. ${sorted.length} bibliothèques, ${texts.size} textes distincts.`,
        'Chacune garde sa licence ; les numéros renvoient aux textes plus bas.',
        '',
        ...index,
        '',
        ...[...texts.values()].flatMap(({ number, text }) => [rule, `[${number}]`, rule, '', text, '']),
    ].join('\n');
}

for (const [kind, file, libraries, expected] of [['npm', NPM_LIST, npmLibraries, npmExpected], ['Rust', RUST_LIST, rustLibraries, rustExpected]]) {
    const found = libraries();
    const missing = [...expected(read)].filter((k) => !found.has(k));
    if (missing.length) throw new Error(`${file} : absentes (${missing.join(', ')})`);
    const text = render(kind, found);
    fs.writeFileSync(path.join(root, file), text);
    console.log(`${file} : ${found.size} bibliothèques, ${Math.round(Buffer.byteLength(text) / 1024)} Ko, ${[...found.values()].filter((l) => l.standard).length} sans fichier de licence`);
}
