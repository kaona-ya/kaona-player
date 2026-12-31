// Where the release scripts send an update, and with which token. Nothing is read from a default place: every
// address, key and token comes from the environment, either the variable itself or a file it names (NAME_FILE).
//
// kaona-api can take the uploads (PUT /v1/updates/…) on an admin address of its own. So:
//   - the PUTs (files and manifest) go to KAONA_API_ADMIN_URL (or the file named by KAONA_API_ADMIN_URL_FILE),
//     else to KAONA_API;
//   - what the installed apps will read (the offer, the file's HEAD, the links printed) stays on the public address
//     (KAONA_API, which has no default: the script stops without it): the check is the one a client makes, and a manifest never
//     carries an admin address (it names files only; kaona-api writes the address);
//   - the token: KAONA_UPDATES_TOKEN_<APP> or KAONA_UPDATES_TOKEN_<APP>_FILE (one per channel), else the shared
//     KAONA_UPDATES_TOKEN or KAONA_UPDATES_TOKEN_FILE.
// An admin address that is set but does not answer stops the script before it builds anything: never a silent
// fall back to the public address. Nothing secret is in this file or printed by it.
import fs from 'node:fs';

const trimBase = (u) => String(u || '').trim().replace(/\/+$/, '');

/** A file's text, or null when it cannot be read. */
export function readText(file) {
    try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

/**
 * A value from the environment: NAME itself, else the content of the file named by NAME_FILE (trimmed), else ''.
 * A NAME_FILE that cannot be read is an error that says so (never a silent empty value).
 */
export function envValue(name, { env = process.env, readFile = readText } = {}) {
    const direct = String(env[name] || '').trim();
    if (direct) return direct;
    const file = String(env[`${name}_FILE`] || '').trim();
    if (!file) return '';
    const text = readFile(file);
    if (text == null) throw new Error(`${name}_FILE : fichier illisible (${file})`);
    return String(text).trim();
}

/** The same, for the scripts: the value, or the reason on stderr and exit 1. */
export function envValueOrExit(name, env = process.env) {
    try { return envValue(name, { env }); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
}

/**
 * The updater's signing key: TAURI_SIGNING_PRIVATE_KEY as given (the key or a path, update-signature.mjs), else
 * the key file named by `keyVar` (KAONA_UPDATE_SIGNING_KEY; Kaona Video's own key: KAONA_VIDEO_UPDATE_SIGNING_KEY).
 * Its password: TAURI_SIGNING_PRIVATE_KEY_PASSWORD (empty allowed), else TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE.
 * Written into `env`; returns the name the key came from, or '' when there is none.
 */
export function loadUpdaterKey(env, { keyVar = 'KAONA_UPDATE_SIGNING_KEY', readFile = readText } = {}) {
    let from = String(env.TAURI_SIGNING_PRIVATE_KEY || '').trim() ? 'TAURI_SIGNING_PRIVATE_KEY' : '';
    if (!from) {
        const file = String(env[keyVar] || '').trim();
        if (file) {
            const key = readFile(file);
            if (key == null) throw new Error(`${keyVar} : fichier de clé illisible (${file})`);
            env.TAURI_SIGNING_PRIVATE_KEY = String(key).trim();
            from = keyVar;
        }
    }
    if (env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD == null) {
        env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = envValue('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', { env, readFile });
    }
    return from;
}

/** The message when the updater's key is missing. */
export function missingKeyMessage(keyVar = 'KAONA_UPDATE_SIGNING_KEY') {
    return `clé de signature des mises à jour absente : poser TAURI_SIGNING_PRIVATE_KEY, ou ${keyVar} (chemin du fichier de clé), avec TAURI_SIGNING_PRIVATE_KEY_PASSWORD ou TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE`;
}

/** The message when no publication token is found for a channel. */
export function missingTokenMessage(app) {
    const own = `KAONA_UPDATES_TOKEN_${String(app || 'root').toUpperCase()}`;
    return `jeton de publication absent (${own}, ${own}_FILE, KAONA_UPDATES_TOKEN ou KAONA_UPDATES_TOKEN_FILE)`;
}

/**
 * An address the token or the check goes to, as given: https, or http to the machine itself (127.0.0.1, localhost),
 * the origin only; else an error naming `name`.
 */
export function checkBaseUrl(raw, name) {
    const base = trimBase(raw);
    let u;
    try { u = new URL(base); } catch { throw new Error(`${name} illisible : « ${base} »`); }
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error(`${name} doit être en https (ou http vers la machine elle-même) : « ${base} »`);
    if (u.username || u.password) throw new Error(`${name} ne porte pas d’identifiants`);
    if (u.search || u.hash || (u.pathname && u.pathname !== '/')) throw new Error(`${name} : l’adresse seule, sans chemin (« ${base} »)`);
    return `${u.protocol}//${u.host}`;
}

export const checkAdminUrl = (raw) => checkBaseUrl(raw, 'KAONA_API_ADMIN_URL');

/** Everything that gives access to a release key: the updater's (also by Tauri 1's names), its password, the Android keystore's. */
export const SIGNING_KEY_VARS = ['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PATH', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
    'TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE', 'KAONA_UPDATE_SIGNING_KEY', 'KAONA_VIDEO_UPDATE_SIGNING_KEY',
    'TAURI_PRIVATE_KEY', 'TAURI_KEY_PASSWORD', 'KAONA_ANDROID_KEYSTORE_PASSWORD', 'KAONA_ANDROID_KEYSTORE_PASSWORD_FILE'];
// Never given to a child either: publication tokens, the admin address, the keystore's place and alias.
const PRIVATE_PREFIXES = ['KAONA_UPDATES_TOKEN', 'KAONA_API_ADMIN_URL', 'KAONA_ANDROID_KEY'];

// Names are compared in capitals: Windows reads them that way, a copy of the environment does not.
/** The names (never the values) of the key variables set in `env`. A build refuses to start when there is one. */
export function signingKeyVarsIn(env) {
    return Object.keys(env).filter((k) => SIGNING_KEY_VARS.includes(k.toUpperCase()) && String(env[k] || '').trim());
}

export function buildKeyMessage(names) {
    return `construction refusée : ${names.join(', ')} dans l’environnement (ou .env.local). Construire sans la clé ni son mot de passe, puis signer le fichier fini avec --artifact=<fichier>.`;
}

/** A copy of `env` for a child: no key, no publication token, no admin address. */
export function withoutPublishSecrets(env) {
    return Object.fromEntries(Object.entries(env).filter(([k]) => {
        const name = k.toUpperCase();
        return !SIGNING_KEY_VARS.includes(name) && !PRIVATE_PREFIXES.some((p) => name.startsWith(p));
    }));
}

/** Removes the same from `env` itself (process.env): a child started without an `env` of its own gets none either. */
export function dropPublishSecrets(env = process.env) {
    const kept = withoutPublishSecrets(env);
    for (const k of Object.keys(env)) if (!(k in kept)) delete env[k];
}

/** One channel's publication token: its own (NAME or NAME_FILE), else the shared one, else ''. */
export function channelToken({ app = 'root', env = process.env, readFile = readText } = {}) {
    const key = String(app || 'root').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return envValue(`KAONA_UPDATES_TOKEN_${key}`, { env, readFile }) || envValue('KAONA_UPDATES_TOKEN', { env, readFile });
}

/** For the scripts: channelToken, or the reason on stderr and exit 1 (missing, or its file unread). */
export function tokenOrExit(app, env = process.env) {
    let token = '';
    try { token = channelToken({ app, env }); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
    if (!token) { console.error('✗ ' + missingTokenMessage(app)); process.exit(1); }
    return token;
}

/**
 * The target of one channel's publication. `app`: the channel's key (root, player, video).
 * Returns { putBase, readBase, token, via } where via says where the PUTs go: 'admin' (the admin address) or
 * 'public' (KAONA_API). `withToken: false` reads no token (token ''): the script asks for it when it sends.
 */
export function publishTarget({ app = 'root', env = process.env, readFile = readText, withToken = true } = {}) {
    const publicRaw = trimBase(env.KAONA_API);
    if (!publicRaw) throw new Error('KAONA_API absent : l’adresse publique de kaona-api (https://…), à poser dans l’environnement ou dans .env.local');
    const readBase = checkBaseUrl(publicRaw, 'KAONA_API');
    const adminRaw = envValue('KAONA_API_ADMIN_URL', { env, readFile });
    const adminBase = adminRaw ? checkAdminUrl(adminRaw) : '';
    const key = String(app || 'root').toLowerCase().replace(/[^a-z0-9]/g, '');
    const token = withToken ? channelToken({ app: key, env, readFile }) : '';
    return { app: key, putBase: adminBase || readBase, readBase, token, via: adminBase ? 'admin' : 'public' };
}

/**
 * The addresses an Android app must accept its updates from: the one it asks (KAONA_API) and the one the answers give
 * the files (KAONA_UPDATE_FILES_URL, the same one written twice when the server has a single name). As the app takes
 * them (UpdateAddress.kt, apk_host.rs): https and a host, without a port or a path.
 */
export function updateBases(env = process.env) {
    if (!trimBase(env.KAONA_API)) throw new Error('KAONA_API absent : l’adresse publique de kaona-api (https://…)');
    if (!trimBase(env.KAONA_UPDATE_FILES_URL)) throw new Error('KAONA_UPDATE_FILES_URL absent : l’adresse que les réponses de kaona-api donnent aux fichiers de mise à jour (voir .env.example)');
    return [...new Set(['KAONA_API', 'KAONA_UPDATE_FILES_URL'].map((name) => {
        const base = checkBaseUrl(env[name], name);
        if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(base)) throw new Error(`${name} : l’appli Android n’accepte qu’une adresse https://hôte, sans port ni chemin (« ${base} »)`);
        return base;
    }))];
}

/**
 * Before a release: the file now online on a channel (`asks`: « android/aarch64 », « video/android/universal ») is at
 * one of `bases`, so the version about to go out would accept the next one. '' when it is, or when nothing is online yet.
 */
export async function onlineFileProblem(readBase, asks, bases, { fetchImpl = fetch } = {}) {
    let url = '';
    try {
        const res = await fetchImpl(`${readBase}/v1/updates/${asks}/0.0.0`);
        if (res.status === 204) return '';
        if (res.status !== 200) return `${readBase} ne dit pas où sont les fichiers en ligne (HTTP ${res.status})`;
        url = String((await res.json()).url || '');
    } catch (e) {
        return `${readBase} ne dit pas où sont les fichiers en ligne (${(e && e.message) || e})`;
    }
    return bases.some((b) => url.startsWith(`${b}/v1/updates/`)) ? '' : `cette version refuserait les fichiers en ligne (${url || 'sans adresse'}) : vérifier KAONA_UPDATE_FILES_URL, puis reconstruire`;
}

/** One line for the console: where the uploads go (never the token). */
export function describeTarget(t) {
    return t.via === 'admin'
        ? `envoi par l’adresse admin ${t.putBase} (lecture et vérification sur ${t.readBase})`
        : `envoi sur ${t.putBase} (KAONA_API_ADMIN_URL absent : adresse publique)`;
}

/**
 * Before a build: the admin address answers (any HTTP status: kaona-api is there), else an error that says why.
 * The public address is not asked. `fetchImpl` for the tests.
 */
export async function ensureReachable(t, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
    if (t.via !== 'admin') return true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
        await fetchImpl(`${t.putBase}/v1/updates/${t.app === 'root' ? '' : t.app + '/'}manifest`, { method: 'GET', signal: ctl.signal });
        return true;
    } catch (e) {
        throw new Error(`l’adresse admin ${t.putBase} ne répond pas (${(e && (e.cause && e.cause.code || e.name || e.message)) || e}) : est-elle joignable d’ici ? Sinon, retirer KAONA_API_ADMIN_URL publie par l’adresse publique.`);
    } finally {
        clearTimeout(timer);
    }
}

/** For the scripts: the target, or the reason on stderr and exit 1 (an admin address written wrong, a file unread). */
export function targetOrExit(app, env = process.env, { withToken = true } = {}) {
    try { return publishTarget({ app, env, withToken }); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
}

/** For the scripts, before the build: where it will go, and the admin address asked once (not in a dry run). */
export async function preflight(t, { dry = false } = {}) {
    console.log('→ ' + describeTarget(t));
    if (dry) return;
    try { await ensureReachable(t); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
}

/** PUT with the token, the error text on failure. A redirect is refused: the upload goes to the address given only. */
export async function putUpdate(t, pathname, body, type, { fetchImpl = fetch } = {}) {
    const res = await fetchImpl(t.putBase + pathname, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) throw new Error(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
