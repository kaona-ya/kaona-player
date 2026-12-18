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
 * The updater's signing key for tauri: TAURI_SIGNING_PRIVATE_KEY as given (tauri reads a key or a path there), else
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

/** For the scripts: loadUpdaterKey, or the reason on stderr and exit 1. */
export function updaterKeyOrExit(env, keyVar = 'KAONA_UPDATE_SIGNING_KEY') {
    let from = '';
    try { from = loadUpdaterKey(env, { keyVar }); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
    if (!from) { console.error('✗ ' + missingKeyMessage(keyVar)); process.exit(1); }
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

/** An admin address as given: https, or http to the machine itself (127.0.0.1, localhost); else an error. */
export function checkAdminUrl(raw) {
    const base = trimBase(raw);
    let u;
    try { u = new URL(base); } catch { throw new Error(`KAONA_API_ADMIN_URL illisible : « ${base} »`); }
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error(`KAONA_API_ADMIN_URL doit être en https (ou http vers la machine elle-même) : « ${base} »`);
    if (u.username || u.password) throw new Error('KAONA_API_ADMIN_URL ne porte pas d’identifiants');
    if (u.search || u.hash || (u.pathname && u.pathname !== '/')) throw new Error(`KAONA_API_ADMIN_URL : l’adresse seule, sans chemin (« ${base} »)`);
    return `${u.protocol}//${u.host}`;
}

/**
 * The target of one channel's publication. `app`: the channel's key (root, player, video).
 * Returns { putBase, readBase, token, via } where via says where the PUTs go: 'admin' (the admin address) or
 * 'public' (KAONA_API).
 */
export function publishTarget({ app = 'root', env = process.env, readFile = readText } = {}) {
    const readBase = trimBase(env.KAONA_API);
    if (!readBase) throw new Error('KAONA_API absent : l’adresse publique de kaona-api (https://…), à poser dans l’environnement ou dans .env.local');
    const adminRaw = envValue('KAONA_API_ADMIN_URL', { env, readFile });
    const adminBase = adminRaw ? checkAdminUrl(adminRaw) : '';
    const key = String(app || 'root').toLowerCase().replace(/[^a-z0-9]/g, '');
    const token = envValue(`KAONA_UPDATES_TOKEN_${key.toUpperCase()}`, { env, readFile })
        || envValue('KAONA_UPDATES_TOKEN', { env, readFile });
    return { app: key, putBase: adminBase || readBase, readBase, token, via: adminBase ? 'admin' : 'public' };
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
export function targetOrExit(app, env = process.env) {
    try { return publishTarget({ app, env }); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
}

/** For the scripts, before the build: where it will go, and the admin address asked once (not in a dry run). */
export async function preflight(t, { dry = false } = {}) {
    console.log('→ ' + describeTarget(t));
    if (dry) return;
    try { await ensureReachable(t); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
}

/** PUT with the token, the error text on failure (as the scripts did each on their own). */
export async function putUpdate(t, pathname, body, type, { fetchImpl = fetch } = {}) {
    const res = await fetchImpl(t.putBase + pathname, { method: 'PUT', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) throw new Error(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
