// Le mode 60 (src/app/smooth.js) dans les 15 langues : chacune de ses phrases y est, et un seul mot par langue pour
// une image du film (« frame »), du compteur au menu. Importé par check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TABLES, loadAllLangs } from '../src/app/i18n.js';

const WORD = {
    en: /frame/i, de: /Bild/, es: /fotograma/i, it: /fotogramm/i, pt: /image(m|ns)/i, nl: /beeld/i, pl: /klat(ki|ek)/i, tr: /kare/i,
    ru: /кадр/i, ar: /إطار/, sv: /bildrut/i, ja: /フレーム/, ko: /프레임/, zh: /帧/,
};
const COUNTED = [
    '{n} image', '{n} images', '{n} image en {s} s', '{n} images en {s} s', '{s} s · {n} images', 'Images perdues', 'quelques images perdues',
    'Le filtre suit tout juste : quelques images perdues', 'En pause, les images continuent de se calculer : jusqu’à {s} s d’avance, {go} Go de mémoire au plus',
    'Les images manquantes sont inventées : 60 images par seconde, sans saccades',
];

export async function smoothLangsTests() {
    await loadAllLangs();
    const src = fs.readFileSync(new URL('../src/app/smooth.js', import.meta.url), 'utf8');
    const said = Object.keys(TABLES.en).filter((k) => [`'${k.replace(/'/g, "\\'")}'`, `"${k}"`, `\`${k}\``].some((q) => src.includes(q)));
    assert.ok(said.length > 120, `${said.length} phrases du mode 60 trouvées`);
    for (const [lang, table] of Object.entries(TABLES)) {
        if (lang === 'fr') continue;
        assert.deepEqual(said.filter((k) => table[k] == null), [], `${lang} : des phrases du mode 60 restent en anglais`);
        for (const k of COUNTED) assert.match(table[k], WORD[lang], `${lang} : « ${k} » dit une image du film avec un autre mot`);
        // L'unité est la même partout : « fps », ou celle de la langue.
        const unit = (k) => table[k].match(/fps|[^\s(（{}\d]+\/[^\s)）\d]+/i)?.[0];
        const units = ['{n} i/s', '{n} i/s (lecture normale)', 'Mode Smooth 60 i/s', 'Mode Smooth (60 i/s)', 'Mode fluide : {n} i/s depuis le serveur', 'Ce film est déjà à plus de 30 i/s : pas besoin du mode fluide.'].map(unit);
        assert.ok(units.every((u) => u && u.slice(0, 2) === units[0].slice(0, 2)), `${lang} : ${units.join(', ')}`);
    }
    console.log(`✓ Mode 60 : ${said.length} phrases dans les 15 langues, un seul mot par langue pour une image`);
}
