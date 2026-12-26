// Aucune phrase écrite en dur là où elle se voit (bulle, libellé, message) sans passer par les 15 langues.
// Le code est lu par son arbre (rollup/parseAst) :
//   - h() (texte et title, aria-label, placeholder, data-tip), toast() et les propriétés label, title, text…
//     traduisent eux-mêmes une phrase connue : il faut sa clé anglaise ;
//   - .textContent, .title, setAttribute, append et les el()/button() propres à un écran écrivent tel quel :
//     la phrase passe par L() ;
//   - un gabarit `… ${x} …` qui porte des mots ne sera jamais une clé : L('… {x} …', { x }).
// Une seconde lecture, plus large, prend tout littéral d'allure française (accent ou mot courant) sans clé, où qu'il
// soit : phrase rendue par une fonction, gabarit « à {} »…
// Échappent encore à ce contrôle : un mot français sans accent ni article (« Saison {} ») rangé dans une variable, une
// phrase qui a sa clé mais qu'on écrit sans L(), le texte d'une Error, et les fichiers sautés ci-dessous.
// En anglais, le mot « take » est refusé.
// `node scripts/check-i18n-slots.mjs <dossier src>` le passe sur un autre arbre.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'rollup/parseAst';
import { TABLES, loadAllLangs } from '../src/app/i18n.js';

// Ce qui se dit partout pareil : noms propres, formats, unités, adresses d'exemple.
const EXCEPTIONS = new Set([
    // Marques et services
    'Jellyfin', 'Kaona Video', 'Kaona Player', 'Kaona ID', 'TMDB', 'OpenSubtitles.com', ' · Wikimedia Commons', 'AirPlay', 'Twitch', 'YouTube', 'NAS', 'VIP', 'TV',
    // Formats d'image et de son
    'HDR10+', 'HDR10', 'HLG', 'SDR', 'Dolby Vision', ' · Dolby Vision ', 'Atmos', 'TrueHD', 'DTS', 'DTS:X', 'DTS-HD', 'DTS-HD Master Audio', 'Dolby Digital', 'Dolby Digital+',
    'Dolby Digital Plus', 'Dolby TrueHD', 'Dolby Atmos', 'Dolby Atmos (TrueHD)', '4K Ultra HD', 'Full HD 1080p', 'MaxCLL / MaxFALL', 'MKV', 'Direct Play', 'Direct Play Jellyfin', ' SME',
    // Qualités et durées
    '1080p · 20 Mbps', '1080p · 8 Mbps (4G/5G)', '720p · 4 Mbps', '480p · 1,5 Mbps', '360p · 0,7 Mbps', '1 min', '15 min', '30 min', '45 min', '60 min', '90 min',
    // Saisies d'exemple et raccourcis
    'Ctrl+O', 'ABCD-EFGH', 'https://example.com/badges.json', 'https://www.opensubtitles.com',
    // Titres de la démonstration
    'Dune : Deuxième Partie', 'Alien : Romulus', 'Le Robot Sauvage', 'The Substance', 'Severance', 'Fallout', 'Arcane', 'Frieren : Beyond Journey’s End',
]);
// Gabarits sans mot à traduire ({} : la valeur insérée).
const GABARITS = new Set([
    'Dolby Vision {}', 'Dolby Vision{}', 'TMDB {}', '{} ({} · {}ch)', ' · Kaona ID {}', 'Letterboxd : {}', ' Letterboxd : {}.', 'MediaInfo : {}', ' · {}{}{} · score {}',
    'AM / PM ({})', ' · HTTP {}', 'Auto {}', 'PC · {}', 'Audio {}',
    // Une ligne de journal.
    'écran non gardé allumé (navigator.wakeLock refusé : {})',
]);
// notif-core.js : son texte est exécuté tel quel par le natif, sans i18n.js. ios-native.js : lignes de journal.
const HORS_ECRAN = new Set(['notif-core.js', 'ios-native.js']);

// Lecture large : ce qui a l'air français.
const FRANCAIS = /[àâçéèêëîïôûùœ’«»]|\b(le|la|les|de|du|des|un|une|et|sur|pas|en|dans|est|sont|au|aux|ce|cette|vos|votre)\b/i;
const JOURNAL = /^(nativeLog|log|warn|error|debug|info|assert|Error)$/;
// Valeurs comparées ou reçues d'un serveur : elles se traduisent là où elles s'affichent, jamais ici.
const VALEURS = new Set(['en partie', 'demandé', 'terminée', 'refusée', 'échouée', 'acceptée', 'à l’arrêt', 'pas encore diffusée', 'effacer le dossier',
    'Mystère|Mystery', 'l’', 'Ouvrir un fichier vidéo local', 'août', 'en-US', 'en-GB', 'de-DE', 'Português', 'Türkçe']);
// Lignes de journal composées avant d'être envoyées, et ce qui n'est pas une phrase.
const TECHNIQUE = new Set([
    'fichier d’origine {} {}, converti sur {}{}', 'HLS réuni en MP4{}', 'fichier d’origine de {} converti sur {} en {} s ({}{}), MP4 ordinaire',
    'resté fragmenté ({})', 'écran non gardé allumé (navigator.wakeLock refusé : {})', 'film ouvert, vidéo {}', 'vidéo {}', 'lecteur fermé', 'réglage coupé',
    'recherche d’une réplique (clavier), il revient au toucher qui la finit', 'image dans l’image', 'appli en arrière-plan, sans vignette',
    'sortie par iOS ou par un geste, le film reste dans la page', 'pont rebranché', 'réglage', 'en {}', 'conversion sur l’appareil {}',
    'sous-titres et affiche {} s', 'repris à {} Mo', 'reparti de zéro ({})',
    'Mode navigateur web : lancez `npm run tauri dev` pour activer le moteur natif libmpv Dolby Vision.',
]);

const ATTRS = new Set(['title', 'aria-label', 'placeholder', 'data-tip', 'aria-description', 'alt']);
const PROPS = new Set(['label', 'title', 'hint', 'sub', 'text', 'placeholder', 'actionLabel', 'aria-label', 'data-tip', 'message', 'note', 'desc', 'description', 'tip', 'empty', 'okLabel', 'cancelLabel', 'confirm', 'subtitle', 'body', 'heading']);
const TARGETS = new Set(['title', 'textContent', 'innerText', 'placeholder', 'alt', 'ariaLabel']);

const name = (n) => (!n ? '' : n.type === 'Identifier' ? n.name : n.type === 'Literal' ? String(n.value) : n.type === 'MemberExpression' ? name(n.property) : '');

/** Les phrases en dur d'un fichier : [{ line, text }]. */
function scan(src, file, en) {
    const found = new Map();
    const report = (node, text) => found.set(node.start, { line: src.slice(0, node.start).split('\n').length, text });
    // raw : l'endroit écrit tel quel ; inL : déjà dans L().
    const value = (n, raw, inL = false) => {
        if (!n) return;
        const again = (x) => value(x, raw, inL);
        if (n.type === 'Literal' && typeof n.value === 'string') {
            if (/\p{L}{3}/u.test(n.value) && !EXCEPTIONS.has(n.value) && (en[n.value] == null || (raw && !inL))) report(n, n.value);
        } else if (n.type === 'TemplateLiteral') {
            const shape = n.quasis.map((q) => q.value.cooked).join('{}');
            if (/\p{L}{2}/u.test(shape) && !GABARITS.has(shape)) report(n, shape);
            // « {libellé} · {version} » : le libellé collé tel quel ne serait plus reconnu.
            else if (raw !== null && /[·:]/.test(shape) && n.expressions.some((e) => e.type === 'Identifier' && e.name === 'label')) report(n, 'label sans L()');
            n.expressions.forEach(again);
        } else if (n.type === 'ConditionalExpression') {
            again(n.consequent);
            again(n.alternate);
        } else if (n.type === 'LogicalExpression') {
            if (n.operator !== '&&') again(n.left);
            again(n.right);
        } else if (n.type === 'BinaryExpression' && n.operator === '+') {
            again(n.left);
            again(n.right);
        } else if (n.type === 'ArrayExpression') n.elements.forEach(again);
        else if (n.type === 'CallExpression') {
            if (name(n.callee) === 'L') value(n.arguments[0], raw, true);
            else if (name(n.callee) === 'join' && n.callee.type === 'MemberExpression') again(n.callee.object);
        }
    };
    const element = (args, raw) => {
        const [, attrs, ...children] = args;
        if (attrs?.type === 'ObjectExpression') for (const p of attrs.properties) if (ATTRS.has(name(p.key))) value(p.value, raw);
        children.forEach((c) => value(c, raw));
    };
    // Les fabriques d'éléments propres à un écran, et le rang de leur texte.
    const ownEl = /const el = \(tag, cls, text\)/.test(src);
    const buttonText = { 'movie-night.js': [1], 'swipe-video.js': [1, 3], 'tv-salon.js': [2] }[file] || [];
    const walk = (n) => {
        if (!n || typeof n.type !== 'string') return;
        if (n.type === 'CallExpression') {
            const fn = name(n.callee);
            const a = n.arguments;
            if (fn === 'h') element(a, false);
            else if (fn === 'el' && file === 'passerelle.js') element(a, true);
            else if (fn === 'el' && ownEl) value(a[2], true);
            else if (fn === 'button') buttonText.forEach((i) => value(a[i], true));
            else if (fn === 'L' || fn === 'toast' || fn === 'section') value(a[0], false);
            else if (fn === 'say') value(a[file === 'movie-night.js' ? 1 : 0], false);
            else if (fn === 'confirm' || fn === 'alert') value(a[0], true);
            else if (fn === 'setAttribute' && ATTRS.has(name(a[0]))) value(a[1], true);
            else if (['append', 'prepend', 'replaceChildren', 'createTextNode'].includes(fn)) a.forEach((x) => value(x, true));
        } else if (n.type === 'Property' && !n.computed && PROPS.has(name(n.key))) value(n.value, false);
        else if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && TARGETS.has(name(n.left.property))) value(n.right, true);
        for (const k in n) {
            const c = n[k];
            if (Array.isArray(c)) c.forEach(walk);
            else if (c && typeof c.type === 'string') walk(c);
        }
    };
    const ast = parseAst(src);
    walk(ast);
    const broad = (n) => {
        if (!n || typeof n.type !== 'string') return;
        const text = n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' ? n.quasis.map((q) => q.value.cooked).join('{}') : null;
        if (text && text.length > 1 && /\p{L}/u.test(text) && FRANCAIS.test(text) && en[text] == null && !/^[a-z0-9_.:/#-]+$/.test(text) && !text.startsWith('<svg')
            && !VALEURS.has(text) && !TECHNIQUE.has(text) && !EXCEPTIONS.has(text) && !GABARITS.has(text) && !(file === 'seerr.js' && n.type === 'Literal')) report(n, text);
        const fn = n.type === 'CallExpression' || n.type === 'NewExpression' ? name(n.callee) : '';
        if (JOURNAL.test(fn) || /Error$/.test(fn)) return;
        for (const k in n) {
            // Le premier argument de L() est la clé : la première lecture la vérifie.
            const c = fn === 'L' && k === 'arguments' ? n[k].slice(1) : n[k];
            if (Array.isArray(c)) c.forEach(broad);
            else if (c && typeof c.type === 'string') broad(c);
        }
    };
    broad(ast);
    return [...found.values()];
}

export async function untranslated(root) {
    await loadAllLangs();
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !/strings|demo/.test(f)).sort();
    return files.flatMap((f) => {
        const file = path.basename(f);
        if (HORS_ECRAN.has(file)) return [];
        return scan(fs.readFileSync(path.join(root, f), 'utf8'), file, TABLES.en).map((r) => `${f.replace(/\\/g, '/')}:${r.line} « ${r.text} »`);
    });
}

const here = fileURLToPath(import.meta.url);
const direct = process.argv[1] && path.resolve(process.argv[1]) === here;
const found = await untranslated(direct && process.argv[2] ? path.resolve(process.argv[2]) : path.join(path.dirname(here), '..', 'src'));
assert.equal(found.length, 0, `${found.length} phrases en dur, sans traduction (clé à ajouter dans src/app/strings/, ou L() à l’endroit) :\n${found.join('\n')}`);
await loadAllLangs();
const banned = Object.values(TABLES.en).filter((v) => /\b(take[sn]?|taking|took)\b/i.test(v));
assert.equal(banned.length, 0, `en anglais, « take » ne s'écrit pas (« use », « recording ») :\n${banned.join('\n')}`);
console.log('✓ Langues : ni littéral d’allure française sans clé, ni « take » en anglais (limites en tête du fichier)');
