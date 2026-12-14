// Les adresses du Jellyfin et du Seerr par défaut de l'appli Vidéo ne sont pas écrites dans le code : la
// construction les pose (variables Vite, comme VITE_KAONA_ADMIN). Vite les lit dans les fichiers d'environnement
// du dossier video/ (.env.local de préférence : git l'ignore ; modèle : video/.env.example), ou dans
// l'environnement du shell quand celui-ci arrive jusqu'à Vite (pas avec build-player.mjs, qui retire du shell
// toute variable VITE_*). Sans elles, l'appli se construit quand même, sans serveur par défaut ; une publication
// ne doit pas partir ainsi : les scripts de publication appellent requireServersEnv.
//
//   node video/scripts/servers-env.mjs          dit si video/ a ses deux adresses (code 1 sinon)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_VARS = Object.freeze(['VITE_KAONA_JELLYFIN_URL', 'VITE_KAONA_SEERR_URL']);
// Ceux que `vite build` lit (mode production), du moins au plus fort.
export const ENV_FILES = Object.freeze(['.env', '.env.local', '.env.production', '.env.production.local']);

const here = path.dirname(fileURLToPath(import.meta.url));
export const VIDEO_DIR = path.resolve(here, '..');

/** Lit un fichier .env (CLÉ=valeur, guillemets simples ou doubles, # pour un commentaire). */
export function parseEnv(text) {
    const out = {};
    for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
        if (!m) continue;
        let v = m[2].trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        else v = v.replace(/\s+#.*$/, '');
        out[m[1]] = v;
    }
    return out;
}

/** Les deux adresses telles que Vite les verrait dans `dir` ; `shell` : l'environnement, s'il arrive jusqu'à Vite. */
export function readServersEnv(dir = VIDEO_DIR, { shell = null } = {}) {
    const found = {};
    const from = {};
    for (const name of ENV_FILES) {
        const file = path.join(dir, name);
        if (!fs.existsSync(file)) continue;
        const vars = parseEnv(fs.readFileSync(file, 'utf8'));
        for (const key of SERVER_VARS) if (vars[key] !== undefined) { found[key] = vars[key]; from[key] = name; }
    }
    if (shell) for (const key of SERVER_VARS) if (shell[key] !== undefined && shell[key] !== '') { found[key] = shell[key]; from[key] = 'environnement'; }
    return { values: found, from };
}

/** Ce qui manque ou ne va pas : [{ key, why }]. Une adresse d'exemple (.example) ne part pas dans une version. */
export function serverProblems(values) {
    const problems = [];
    for (const key of SERVER_VARS) {
        const v = String((values && values[key]) || '').trim();
        if (!v) { problems.push({ key, why: 'absente' }); continue; }
        let url = null;
        try { url = new URL(v); } catch { /* dit ci-dessous */ }
        if (!url || !/^https?:$/.test(url.protocol) || !url.hostname) problems.push({ key, why: 'pas une adresse http(s) complète' });
        else if (/(^|\.)example$|\.example\.(com|org|net)$/i.test(url.hostname)) problems.push({ key, why: 'adresse d’exemple (celle de .env.example)' });
    }
    return problems;
}

/** Arrête le script (code 1) si une adresse manque, en disant laquelle et où la mettre. */
export function requireServersEnv(dir = VIDEO_DIR, { who = 'publication', shell = null } = {}) {
    const { values, from } = readServersEnv(dir, { shell });
    const problems = serverProblems(values);
    if (!problems.length) {
        console.log(`→ adresses du Jellyfin et du Seerr par défaut : ${SERVER_VARS.map((k) => `${k} (${from[k]})`).join(', ')}`);
        return values;
    }
    console.error(`✗ ${who} : adresse de serveur manquante pour l’appli Vidéo`);
    for (const p of problems) console.error(`  ${p.key} : ${p.why}`);
    console.error(`  À mettre dans ${path.join(dir, '.env.local')} (ignoré par git ; modèle : .env.example),`);
    console.error('  sur chaque machine qui construit une version (PC, Mac). Rien n’a été construit ni envoyé.');
    process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    requireServersEnv(VIDEO_DIR, { who: 'servers-env', shell: process.env });
}
