// Les pastilles des formats (src/app/logos.js, format-logos.js) : chaque texte a une longueur fixée et tient dans sa boîte,
// quelle que soit la police de l'appareil (sans quoi la dernière lettre est coupée à droite). Importé par check.mjs.

import assert from 'node:assert/strict';
import { formatLogos } from '../src/app/logos.js';
import { formatLogoList } from '../src/app/format-logos.js';

const formats = [];
for (const dvProfile of ['', 'P8'])
    for (const hdrType of ['', 'HDR10', 'HDR10+', 'HLG'])
        for (const resolution of ['', '4K UHD', '1080p', '720p'])
            for (const audioTag of ['', 'TrueHD Atmos', 'TRUEHD', 'DTS-HD MA', 'DTS:X', 'DTS', 'EAC3', 'AC3', 'FLAC', 'PCM']) formats.push({ dvProfile, hdrType, resolution, audioTag });

let seen = 0;
for (const logo of formats.flatMap((f) => [...formatLogos(f), ...formatLogoList(f)])) {
    const width = Number(/viewBox="0 0 ([\d.]+) /.exec(logo.svg)[1]);
    let end = 0;
    for (const [, attrs, word] of logo.svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)) {
        const num = (name) => Number((new RegExp(`(?:^| )${name}="([\\d.]+)"`).exec(attrs) || [])[1]);
        assert.ok(num('textLength') > 0, `${logo.title} : « ${word} » n'a pas de longueur fixée`);
        assert.ok(num('x') >= end, `${logo.title} : « ${word} » recouvre le mot d'avant`);
        end = num('x') + num('textLength');
        seen++;
    }
    assert.ok(end <= width, `${logo.title} : le texte finit à ${end}, la boîte à ${width}`);
}
assert.ok(seen > 100);
console.log('✓ Pastilles des formats : chaque mot entier dans sa boîte');
