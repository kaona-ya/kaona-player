// Les 15 langues de Kaona Video (src/app/i18n.js) : l'anglais est la liste de référence, les treize autres
// langues l'ont en entier (A_TRADUIRE : les phrases seulement en anglais et en allemand, zéro et à garder ainsi).
// Aucune phrase vide, les mêmes {repères} que la phrase
// française ; L() retombe sur l'anglais puis le français ; l'arabe s'écrit de droite à gauche. Importé par check.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LANGS, LANG_LABELS, TABLES, loadAllLangs, getLang, L, pickLang } from '../src/app/i18n.js';

await loadAllLangs();

const names = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const ref = Object.keys(TABLES.en);
const COMPLETES = ['en', 'de'];
const A_TRADUIRE = 0;
const socle = Object.keys(TABLES.es).sort();
assert.ok(ref.length > 300, `trop peu de phrases en anglais (${ref.length})`);
assert.equal(LANGS.length, 15);
for (const code of LANGS) {
    assert.ok(LANG_LABELS[code], `pas de nom pour ${code}`);
    if (code === 'fr') continue;
    const dict = TABLES[code];
    assert.ok(dict, `pas de table pour ${code}`);
    const keys = Object.keys(dict);
    assert.deepEqual(keys.sort(), COMPLETES.includes(code) ? [...ref].sort() : socle, `${code} : pas les mêmes phrases que les autres langues`);
    for (const k of keys) {
        assert.ok(TABLES.en[k] != null, `${code} : « ${k} » manque en anglais`);
        assert.ok(typeof dict[k] === 'string' && dict[k].trim(), `${code} : « ${k} » vide`);
        assert.equal(names(dict[k]), names(k), `${code} : « ${k} » n'a pas les mêmes repères`);
        // h() traduit encore ce que L() a déjà traduit : une traduction ne doit pas être elle-même une autre phrase.
        if (dict[k] !== k && dict[dict[k]] != null) assert.equal(dict[dict[k]], dict[k], `${code} : « ${dict[k]} » serait traduit deux fois`);
    }
}

assert.equal(ref.length - socle.length, A_TRADUIRE, 'une phrase nouvelle se traduit dans les 15 langues, une phrase traduite ne se retire pas : le nombre de phrases seulement en anglais et en allemand');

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
// L'avance du mode 60 : la virgule ou le point décimal de la langue.
const { leadText } = await import('./src/app/smooth.js');
const lead = { seconds: 6.65, images: 399, state: '' };
assert.ok(leadText(lead).startsWith('6,7 '), leadText(lead));
await setLang('en');
assert.ok(leadText(lead).startsWith('6.7 '), leadText(lead));
// Les autres textes du mode 60 et les cadences : même règle, et une phrase entière par langue.
const { fmtFps, prepText, prepareView, smoothOptions, localGaugeOf } = await import('./src/app/smooth.js');
const { rateChange, hzBadgeText } = await import('./src/app/frame-rate.js');
const texts = () => [fmtFps(23.976), rateChange(23.976, 59.94), hzBadgeText(23.976), prepText(3, 10), prepareView({ running: true, elapsedSec: 9, expectedSec: 90 }).text, smoothOptions({ nas: true, local: 'ready' }).map((o) => o.note).at(-1), localGaugeOf({ vfFps: 59.9 }).label];
assert.deepEqual(texts(), ['23.976', '23.976 → 59.94 FPS', '23.976 Hz', 'Preparing smooth mode… 3 / 10 s', 'Preparing the engine… 10% · 9 s', 'RIFE, 60 fps', '59.90 fps']);
await setLang('de');
assert.deepEqual(texts().slice(0, 3), ['23,976', '23,976 → 59,94 FPS', '23,976 Hz']);
await setLang('ar');
assert.equal(fmtFps(23.976), '23.976', 'des chiffres latins, comme le reste du lecteur');
await setLang('ja');
assert.equal(L('Accueil'), TABLES.ja.Accueil);
await setLang('ar');
assert.equal(isRtl(getLang()), true);
await setLang('xx-YY');
assert.equal(getLang(), 'en', 'une langue hors des 15 : anglais');
await setLang('fr');
assert.equal(L('Accueil'), 'Accueil');
// Le nom d'une langue (une piste, une fiche, un message) suit la langue montrée ; les packs d'icônes gardent le français.
const { langName, langNameFr, langInText, trackName } = await import('./src/app/profile.js');
const { langLabel } = await import('./src/app/atelier-core.js');
const named = () => [langName('eng'), langName('ara'), langInText('eng'), trackName({ lang: 'fre', title: 'VFF', forced: true }), langLabel('fr-CA'), langNameFr('eng')];
assert.deepEqual(named(), ['Anglais', 'Arabe', 'anglais', 'Français · VFF · forcés', 'Français (Canada)', 'Anglais']);
await setLang('en');
assert.deepEqual(named(), ['English', 'Arabic', 'English', 'French · VFF · forced', 'French (Canada)', 'Anglais']);
await setLang('ru');
assert.deepEqual(named().slice(0, 3), ['Английский', 'Арабский', 'английский']);
assert.equal(langName('und'), TABLES.ru['Langue inconnue']);
await setLang('fr');
// Dans Kaolu Player : les onglets de la barre sont dans la langue montrée ; seul ce que la coquille masque
// reste en français.
globalThis.window = { parent: { kaonaPlayer: { language: 'de' } } };
await setLang('de');
for (const tab of ['Accueil', 'Recherche', 'Découvrir']) assert.equal(L(tab), TABLES.de[tab], tab);
assert.equal(L('Thème'), 'Thème');
`;
execFileSync(process.execPath, ['--input-type=module', '-e', child], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit' });
// Sans Kaolu Player ni kaona:locale, la langue du système quand elle est des 15, sinon l'anglais.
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

// L'application tutoie, en français comme en allemand. En allemand, « Sie » et « Ihr » en tête de phrase veulent aussi
// dire « ils » et « leur » : seuls une forme en cours de phrase et un ordre (« Wählen Sie ») sont refusés.
const VOUVOIE = /(?<![\p{L}-])(?:vous|votre|vos|(?!(?:assez|chez|nez|rendez)(?!\p{L}))\p{L}{2,}ez)(?![\p{L}])/iu;
const SIEZT = /\p{Ll} (?:Sie|Ihnen|Ihr(?:e[nmrs]?)?)(?!\p{L})|(?<!\p{L})\p{Lu}\p{Ll}+n Sie(?!\p{L})|(?<!\p{L})Ihnen(?!\p{L})/u;
for (const bad of ['Choisissez un film', 'Dans votre musique', 'Réessayez', 'Pour vous']) assert.match(bad, VOUVOIE);
for (const ok of ['Pas assez de place', 'Un rendez-vous chez toi', 'Choisis un film']) assert.doesNotMatch(ok.replace('rendez-vous', 'rendez'), VOUVOIE);
for (const bad of ['Wählen Sie einen Film', 'Weil Sie hören', 'Aus Ihren Genres', 'Ihnen gefällt']) assert.match(bad, SIEZT);
for (const ok of ['Das sind Bilder: Sie behalten ihr Aussehen.', 'Ihr Text lässt sich nicht durchsuchen']) assert.doesNotMatch(ok, SIEZT);
assert.deepEqual(ref.filter((k) => VOUVOIE.test(k)), [], 'une phrase française vouvoie');
assert.deepEqual(ref.filter((k) => SIEZT.test(TABLES.de[k])).map((k) => TABLES.de[k]), [], 'une phrase allemande vouvoie');
{
    // Les textes écrits dans le code sans passer par une table (hors films de démonstration et commentaires).
    const fs = await import('node:fs');
    const root = fileURLToPath(new URL('../src', import.meta.url));
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.includes('strings') && !/demo|seerr\.js$/.test(f));
    const found = [];
    for (const f of files) {
        const src = fs.readFileSync(`${root}/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/ .*$/gm, '$1');
        for (const m of src.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) {
            const text = m[0].replace(/rotateZ|(?:pour|que)-vous[\w-]*|\bvos-[\w-]+/g, '');
            const hit = text.match(VOUVOIE);
            if (hit) found.push(`${f} : ${text.slice(Math.max(0, hit.index - 40), hit.index + 40)}`);
        }
    }
    assert.deepEqual(found, [], 'un texte du code vouvoie');
}

console.log(`✓ Langues : 15 langues, ${ref.length} phrases dans chacune, repères identiques, repli anglais puis français, arabe de droite à gauche`);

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
