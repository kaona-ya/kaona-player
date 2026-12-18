// Les 15 langues de Kaona Video (src/app/i18n.js) : chaque langue a toutes les phrases de l'anglais
// (la liste de référence), aucune vide, avec les mêmes {repères} que la phrase française ; L() retombe
// sur l'anglais puis le français ; l'arabe s'écrit de droite à gauche. Importé par check.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LANGS, LANG_LABELS, TABLES, loadAllLangs, getLang, L, pickLang } from '../src/app/i18n.js';

await loadAllLangs();

const names = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const ref = Object.keys(TABLES.en);
assert.ok(ref.length > 300, `trop peu de phrases en anglais (${ref.length})`);
assert.equal(LANGS.length, 15);
for (const code of LANGS) {
    assert.ok(LANG_LABELS[code], `pas de nom pour ${code}`);
    if (code === 'fr') continue;
    const dict = TABLES[code];
    assert.ok(dict, `pas de table pour ${code}`);
    assert.deepEqual(Object.keys(dict).sort(), [...ref].sort(), `${code} : pas les mêmes phrases que l'anglais`);
    for (const k of ref) {
        assert.ok(typeof dict[k] === 'string' && dict[k].trim(), `${code} : « ${k} » vide`);
        assert.equal(names(dict[k]), names(k), `${code} : « ${k} » n'a pas les mêmes repères`);
        // h() traduit encore ce que L() a déjà traduit : une traduction ne doit pas être elle-même une autre phrase.
        if (dict[k] !== k && dict[dict[k]] != null) assert.equal(dict[dict[k]], dict[k], `${code} : « ${dict[k]} » serait traduit deux fois`);
    }
}

// Avant startLang() (les tests de node) : le français, tel quel.
assert.equal(getLang(), 'fr');
assert.equal(L('Accueil'), 'Accueil');
assert.equal(L('Reprendre à {time}', { time: '0:12' }), 'Reprendre à 0:12');
// Une phrase inconnue (un titre de film, un nom) passe telle quelle.
assert.equal(L('Blade Runner 2049'), 'Blade Runner 2049');

// Changer de langue touche tout le module : dans un processus à part, pour ne pas déranger les autres
// essais de check.mjs, qui tournent en même temps et attendent du français.
const child = `
import assert from 'node:assert/strict';
import { TABLES, setLang, getLang, L, isRtl, frOf } from './src/app/i18n.js';
await setLang('de');
assert.equal(L('Accueil'), TABLES.de.Accueil);
assert.ok(L('{n} titres', { n: 5 }).includes('5'));
assert.equal(L('Blade Runner 2049'), 'Blade Runner 2049');
assert.equal(frOf(TABLES.de['Reprendre la lecture']), 'Reprendre la lecture');
assert.equal(frOf('Blade Runner 2049'), 'Blade Runner 2049');
await setLang('ja');
assert.equal(L('Accueil'), TABLES.ja.Accueil);
await setLang('ar');
assert.equal(isRtl(getLang()), true);
await setLang('xx-YY');
assert.equal(getLang(), 'en', 'une langue hors des 15 : anglais');
await setLang('fr');
assert.equal(L('Accueil'), 'Accueil');
// Dans Kaona Player : les onglets de la barre sont dans la langue montrée ; seul ce que la coquille masque
// reste en français.
globalThis.window = { parent: { kaonaPlayer: { language: 'de' } } };
await setLang('de');
for (const tab of ['Accueil', 'Recherche', 'Découvrir']) assert.equal(L(tab), TABLES.de[tab], tab);
assert.equal(L('Thème'), 'Thème');
`;
execFileSync(process.execPath, ['--input-type=module', '-e', child], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit' });
// Sans Kaona Player ni kaona:locale, la langue du système quand elle est des 15, sinon l'anglais.
assert.ok(LANGS.includes(pickLang()));
{
    const real = ['navigator', 'localStorage'].map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]);
    const stored = new Map();
    const put = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, value });
    put('localStorage', { getItem: (k) => (stored.has(k) ? stored.get(k) : null) });
    put('navigator', { language: 'pt-BR' });
    assert.equal(pickLang(), 'pt', 'premier lancement : la langue du système');
    put('navigator', { language: 'he-IL' });
    assert.equal(pickLang(), 'en', 'hors des 15 : anglais');
    stored.set('kaona:locale', 'ko');
    assert.equal(pickLang(), 'ko', 'kaona:locale avant le système');
    stored.set('kaona:locale', 'auto');
    put('navigator', { language: 'nl-NL' });
    assert.equal(pickLang(), 'nl', '« auto » suit le système');
    for (const [name, was] of real) {
        if (was) Object.defineProperty(globalThis, name, was);
        else delete globalThis[name];
    }
}

// Chaque phrase écrite telle quelle dans L('…') est dans la liste de référence (« TV » se dit partout pareil).
{
    const fs = await import('node:fs');
    const root = fileURLToPath(new URL('../src', import.meta.url));
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.includes('strings'));
    for (const f of files) {
        const src = fs.readFileSync(`${root}/${f}`, 'utf8');
        for (const m of src.matchAll(/\bL\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")\s*[,)]/g)) {
            const key = (m[1] ?? m[2]).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1');
            assert.ok(key === 'TV' || key in TABLES.en, `${f} : « ${key} » n'est dans aucune table`);
        }
    }
}

console.log(`✓ Langues : ${LANGS.length} langues, ${ref.length} phrases chacune, repères identiques, repli anglais puis français, arabe de droite à gauche`);

// fiche de passation 34 §3 : l'heure de fin et le temps restant du lecteur passent par L() (la démo web en anglais
// montrait « Fin à 22:58 »). Plus aucun gabarit français en dur pour eux dans app.js.
{
    const fs = await import('node:fs');
    const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    for (const raw of ['`Fin à ${', ' · fin à ${', '`Reste ${', '`reste ${p.', "`${m} min` : 'moins d’une minute'", "'20:42 · fin à 22:58'"]) {
        assert.ok(!app.includes(raw), `app.js : « ${raw} » en dur`);
    }
    assert.equal(TABLES.en['Fin à {time}'], 'Ends at {time}');
    assert.equal(TABLES.en['Reste {left} · fin à {time}'], '{left} left · ends at {time}');
    assert.equal(L('Fin à {time}', { time: '22:58' }), 'Fin à 22:58');
}
