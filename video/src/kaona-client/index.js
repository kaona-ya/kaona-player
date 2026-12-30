// Kaolu Account & Google TV Pairing Client for Kaona Video (Android, Google TV, Windows, iOS)
// Connects to kaona-api (shared Kaolu Account backend, address from the build) and local LAN Pairing Bridge.
// Synchronizes:
//   - Account session (/v1/auth/magic-link, /v1/auth/magic-link/verify, /v1/auth/device-code, /v1/auth/device-code/poll, /v1/auth/device-code/approve)
//   - Server sources (/v1/me/sources — GET, PUT /v1/me/sources/:id, DELETE /v1/me/sources/:id)
//   - Shared settings (/v1/me/settings — GET, PUT /v1/me/settings)
//   - End-to-End Encrypted Smartphone -> Google TV Pairing Bundle (AES-256-GCM keyed by the 8-char pairing code)
//   - The profile: a Jellyfin account of the linked server opens its Kaolu Account (/v1/auth/jellyfin), its
//     preferences (/v1/me/profile-prefs), and the admin's routes (/admin/v1/*), on their own
//     port (a private address), with the Jellyfin token asked to Jellyfin at every call.

import { hash } from '../app/dom.js';
import { L } from '../app/i18n.js';
import { pageFetch } from '../sources/answer-within.js';

// The address of kaona-api comes from the build (VITE_KAONA_API, in a .env.local that git ignores). Without it
// the client has no server to call and says so.
export const DEFAULT_KAONA_API = String((import.meta.env && import.meta.env.VITE_KAONA_API) || '').replace(/\/+$/, '');
// The admin's port is not written here: it comes from the build (VITE_KAONA_ADMIN, in a .env.local that
// git ignores) or from the setting kaona:adminUrl. Without it, the admin's routes say so instead of guessing.
export const DEFAULT_KAONA_ADMIN = String((import.meta.env && import.meta.env.VITE_KAONA_ADMIN) || '');
export const LAN_PAIR_BRIDGES = [];
export const SOURCE_FIELDS = ['id', 'kind', 'name', 'url', 'username', 'addedAt', 'key', 'spare'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizePairCode(v) {
    return String(v || '').toUpperCase().replace(/[\s-]+/g, '');
}

export function formatPairCode(v) {
    const clean = normalizePairCode(v);
    if (clean.length === 8) return clean.slice(0, 4) + '-' + clean.slice(4);
    return clean;
}

function generateLocalPairCode() {
    let s = '';
    for (let i = 0; i < 8; i++) {
        s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return s.slice(0, 4) + '-' + s.slice(4);
}

function bytesToBase64(bytes) {
    let bin = '';
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    return btoa(bin);
}

function base64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
}

// Pure-JS stream cipher fallback for WebView contexts without crypto.subtle
function streamXorBytes(dataBytes, secretStr, saltHex) {
    const out = new Uint8Array(dataBytes.length);
    let state = String(secretStr) + '|' + String(saltHex);
    let block = [];
    for (let i = 0; i < dataBytes.length; i++) {
        if (i % 16 === 0) {
            const h1 = hash(state + ':' + i);
            const h2 = hash(h1 + ':' + secretStr + ':' + (i >> 4));
            const hex = (h1 + h2 + hash(h2 + h1)).padEnd(32, '0');
            block = [];
            for (let j = 0; j < 16; j++) {
                block.push(parseInt(hex.slice(j * 2, j * 2 + 2), 16) & 0xff);
            }
        }
        out[i] = dataBytes[i] ^ block[i % 16];
    }
    return out;
}

export async function encryptSyncBundle(payloadObj, secretString) {
    const secret = String(secretString || '').trim();
    if (!secret) return null;
    const jsonBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(salt);
        crypto.getRandomValues(iv);
    } else {
        for (let i = 0; i < 16; i++) salt[i] = Math.floor(Math.random() * 256);
        for (let i = 0; i < 12; i++) iv[i] = Math.floor(Math.random() * 256);
    }

    if (typeof crypto !== 'undefined' && crypto.subtle) {
        try {
            const baseKey = await crypto.subtle.importKey(
                'raw',
                new TextEncoder().encode(secret),
                'PBKDF2',
                false,
                ['deriveKey']
            );
            const aesKey = await crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt, iterations: 60000, hash: 'SHA-256' },
                baseKey,
                { name: 'AES-GCM', length: 256 },
                false,
                ['encrypt']
            );
            const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, jsonBytes);
            return {
                alg: 'A256GCM',
                s: bytesToBase64(salt),
                iv: bytesToBase64(iv),
                ct: bytesToBase64(ct),
            };
        } catch {
            /* fallback below */
        }
    }

    const saltHex = bytesToBase64(salt);
    const xored = streamXorBytes(jsonBytes, secret, saltHex);
    return {
        alg: 'KXOR1',
        s: saltHex,
        ct: bytesToBase64(xored),
        chk: hash(secret + ':' + JSON.stringify(payloadObj)),
    };
}

export async function decryptSyncBundle(encryptedObj, secretString) {
    if (!encryptedObj || typeof encryptedObj !== 'object') return null;
    const secret = String(secretString || '').trim();
    if (!secret) return null;

    if (encryptedObj.alg === 'A256GCM' && typeof crypto !== 'undefined' && crypto.subtle) {
        try {
            const salt = base64ToBytes(encryptedObj.s);
            const iv = base64ToBytes(encryptedObj.iv);
            const ct = base64ToBytes(encryptedObj.ct);
            const baseKey = await crypto.subtle.importKey(
                'raw',
                new TextEncoder().encode(secret),
                'PBKDF2',
                false,
                ['deriveKey']
            );
            const aesKey = await crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt, iterations: 60000, hash: 'SHA-256' },
                baseKey,
                { name: 'AES-GCM', length: 256 },
                false,
                ['decrypt']
            );
            const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
            return JSON.parse(new TextDecoder().decode(plainBuf));
        } catch {
            return null;
        }
    }

    if (encryptedObj.alg === 'KXOR1') {
        try {
            const ct = base64ToBytes(encryptedObj.ct);
            const plainBuf = streamXorBytes(ct, secret, encryptedObj.s);
            const text = new TextDecoder().decode(plainBuf);
            const parsed = JSON.parse(text);
            if (encryptedObj.chk && hash(secret + ':' + JSON.stringify(parsed)) !== encryptedObj.chk) {
                return null;
            }
            return parsed;
        } catch {
            return null;
        }
    }
    return null;
}

export function normalizeSourceUrl(url) {
    let u = String(url || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/+$/, '').replace(/\/web\/?(index\.html)?$/i, '');
}

export function derivedSourceId(s) {
    const kind = (s && s.kind) || 'jellyfin';
    const url = normalizeSourceUrl(s && s.url);
    const username = String((s && s.username) || '').trim();
    return 'src:' + hash(`${kind}|${url}|${username}`);
}

export function publicSource(source) {
    if (!source || typeof source !== 'object') return null;
    // Sans `user:password@` ; l'identifiant reste tiré de l'adresse saisie.
    const url = withoutUserinfo(normalizeSourceUrl(source.url));
    if (!url) return null;
    const id = String(source.accountId || source.id || derivedSourceId(source)).slice(0, 80);
    const out = {
        id: id.startsWith('src:') ? id : derivedSourceId(source),
        kind: source.kind || 'jellyfin',
        name: String(source.name || 'Jellyfin').slice(0, 120),
        url,
        username: String(source.username || '').slice(0, 200),
        addedAt: Number(source.addedAt || source.added_at) || Date.now(),
    };
    if (source.key) out.key = String(source.key).slice(0, 120);
    if (source.spare) out.spare = withoutUserinfo(normalizeSourceUrl(source.spare));
    return out;
}

/** Une adresse sans son `user:password@` ; ce qui n'est pas une adresse reste tel quel. */
export function withoutUserinfo(url) {
    let u;
    try {
        u = new URL(url);
    } catch {
        return url;
    }
    if (!u.username && !u.password) return url;
    u.username = '';
    u.password = '';
    return u.href.replace(/\/+$/, '');
}

export function isSameAccountSource(localSrv, remoteSrc) {
    if (!localSrv || !remoteSrc) return false;
    if (derivedSourceId(localSrv) === remoteSrc.id) return true;
    const u1 = normalizeSourceUrl(localSrv.url).toLowerCase();
    const u2 = normalizeSourceUrl(remoteSrc.url).toLowerCase();
    if (!u1 || !u2 || u1 !== u2) return false;
    const usr1 = String(localSrv.username || '').trim().toLowerCase();
    const usr2 = String(remoteSrc.username || '').trim().toLowerCase();
    return !usr1 || !usr2 || usr1 === usr2;
}

// Les conditions d'utilisation avant un message : la fenêtre que l'appli pose
// (terms-gate.js), appelée quand kaona-api refuse pour elles ; acceptées, le même envoi repart, une fois.
let termsHook = null;
export function setVideoTermsHook(fn) { termsHook = typeof fn === 'function' ? fn : null; }

// Refusé pour la sorte de session (ouverte par un code d'appareil, par un serveur Jellyfin, pour une seule appli) : la
// connexion par e-mail l'ouvre. Un compte sans adresse lit la phrase du serveur, qui nomme son chemin à lui.
const SCOPE_TEXT = {
    code_scope: 'Cet appareil a été connecté avec un code : pour cela, connectez-vous par e-mail.',
    media_scope: 'Cet appareil est connecté par votre serveur Jellyfin : pour cela, connectez-vous par e-mail.',
    app_scope: 'La connexion de cet appareil est limitée à une appli : pour cela, connectez-vous par e-mail.',
};
export const isScopeRefusal = (e) => !!(e && e.data) && Object.hasOwn(SCOPE_TEXT, e.data.code || '');
// La fenêtre que l'appli pose (email-sign-in.js) : async ({ code, text }) → connecté par e-mail au même compte ?
let accessHook = null;
export function setVideoAccessHook(fn) { accessHook = typeof fn === 'function' ? fn : null; }

/** adminAccess d'une réponse de GET /v1/auth/me : cette session ouvre-t-elle l'administration ? null : pas dit. */
export const adminAccessOf = (r) => (r && typeof r === 'object' && typeof r.adminAccess === 'boolean' ? r.adminAccess : null);

/** isAdmin of a GET /v1/auth/me answer: true, false, or null when it does not say (top level, `user`, `features.admin`). */
export function adminOf(r) {
    if (!r || typeof r !== 'object') return null;
    if (typeof r.isAdmin === 'boolean') return r.isAdmin;
    if (r.user && typeof r.user.isAdmin === 'boolean') return r.user.isAdmin;
    if (r.features && typeof r.features.admin === 'boolean') return r.features.admin;
    return null;
}

// The administrator role on this device. Only kaona-api decides it (GET /v1/auth/me: isAdmin), never the
// administrator of a Jellyfin server. Its answer can come late (offline start, a session just made): the last answer
// kept on this device for the same account stands in for it (localStorage, VIDEO_ADMIN_KEY); an answer never kept for
// this account means no. The kept answer is dropped at a sign-out or when another account signs in.
export const VIDEO_ADMIN_KEY = 'kaona:video-admin';
/** « Demander » pour ce compte (canRequest de GET /v1/auth/me), gardé sur l'appareil par la même règle. */
export const VIDEO_REQUEST_KEY = 'kaona:video-request';

/**
 * The rule. `isAdmin`: what the account says now (true, false, or null when not said); `kept`: the value kept on this
 * device ('<account>:1' or '<account>:0', or null); `account`: the account signed in now ('' when none).
 * Returns { allowed, keep } where keep is the value to store, '' to drop the kept one, or null to leave it as it is.
 */
export function adminDecision({ isAdmin = null, kept = null, account = '' } = {}) {
    const who = String(account || '');
    const others = kept != null && kept !== '' && !String(kept).startsWith(`${who}:`);
    if (!who) return { allowed: false, keep: kept != null && kept !== '' ? '' : null };
    if (isAdmin === true) return { allowed: true, keep: `${who}:1` };
    if (isAdmin === false) return { allowed: false, keep: `${who}:0` };
    if (others) return { allowed: false, keep: '' };
    return { allowed: kept === `${who}:1`, keep: null };
}

const defaultAdminStore = () => {
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
        return null;
    }
};

/** Asks the account (accountRole), applies adminDecision and keeps its answer: true when this account is the administrator. */
export async function resolveAccountAdmin({ kaona, store = defaultAdminStore() } = {}) {
    const signedIn = !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
    let isAdmin = null;
    if (signedIn && typeof kaona.accountRole === 'function') {
        try {
            const r = await kaona.accountRole();
            isAdmin = r && typeof r.isAdmin === 'boolean' ? r.isAdmin : null;
        } catch {
            isAdmin = null; // kaona-api out of reach: the kept answer decides
        }
    }
    const me = signedIn && typeof kaona.me === 'function' ? kaona.me() : null;
    const account = me && (me.id || me.handle || me.email) ? String(me.id || me.handle || me.email) : '';
    let kept = null;
    try {
        kept = store ? store.getItem(VIDEO_ADMIN_KEY) : null;
    } catch {
        kept = null;
    }
    const d = adminDecision({ isAdmin, kept, account });
    if (store && d.keep !== null && d.keep !== kept) {
        try {
            if (d.keep === '') store.removeItem(VIDEO_ADMIN_KEY);
            else store.setItem(VIDEO_ADMIN_KEY, d.keep);
        } catch {
            /* full or refused */
        }
    }
    return d.allowed;
}

export function createKaonaClient({ db, baseUrl = DEFAULT_KAONA_API, adminUrl = DEFAULT_KAONA_ADMIN, fetchImpl } = {}) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    const adminBase = String(adminUrl || '').replace(/\/+$/, '');
    const doFetch = fetchImpl || pageFetch;
    // { token, user: { id, email, handle }, expiresAt, signedInAt, jellyfin?: { serverId, userId, name, admin, localServerId } }
    let session = null;
    // Les conditions d'utilisation déjà lues acceptées pour cette session ; par jeton : un autre compte relit.
    let termsOkFor = null;
    // Avant un message ou une invitation : les conditions, même quand kaona-api ne les
    // impose pas : `terms.accepted` de GET /v1/auth/me ; pas acceptées, la
    // fenêtre (terms-gate.js) puis POST /v1/me/terms ; refusées, rien ne part. Un kaona-api sans `terms` (plus
    // ancien) ou la lecture en échec : l'envoi part, le serveur décide. Et un refus terms_required (une version plus
    // récente) les montre encore, puis le même envoi repart, une fois.
    async function termsAccept(version, url) {
        if (!(await termsHook({ version, url }))) throw Object.assign(new Error('Accepte les conditions d’utilisation pour envoyer un message.'), { code: 'terms_declined' });
        await call('POST', '/v1/me/terms', { body: { version } });
        termsOkFor = session && session.token;
    }
    async function withTerms(fn) {
        if (termsHook && session && termsOkFor !== session.token) {
            let terms = null;
            try { const r = await call('GET', '/v1/auth/me'); terms = r && r.terms; } catch { terms = null; }
            if (terms && terms.accepted === false) await termsAccept(Number(terms.version) || 1, terms.url);
            else if (terms && terms.accepted === true) termsOkFor = session.token;
        }
        try { return await fn(); } catch (e) {
            const data = e && e.data;
            if (data && data.code === 'terms_required' && termsHook) {
                await termsAccept(data.termsVersion || 1, data.termsUrl);
                return fn();
            }
            throw e;
        }
    }

    // Une action demandée ici et refusée pour la sorte de session : la connexion par e-mail, puis la même, une fois.
    async function withAccess(fn) {
        try { return await fn(); } catch (e) {
            if (!isScopeRefusal(e) || !accessHook || !session || !session.user || !session.user.email) throw e;
            if ((await accessHook({ code: e.data.code, text: e.message })) !== true) throw e;
            return fn();
        }
    }

    // Ce que la dernière réponse du compte dit de cette session (adminAccess), pour ce jeton seulement.
    let access = { token: '', admin: null, request: null };

    const persist = async () => {
        if (db && db.settings) await db.settings.set('kaona:session', session).catch(() => {});
    };

    async function call(method, path, { body, auth = true, at = base, headers: extra = null, timeoutMs = 0 } = {}) {
        const headers = { Accept: 'application/json', ...(extra || {}) };
        if (body) headers['Content-Type'] = 'application/json';
        if (auth && session && session.token) {
            headers.Authorization = `Bearer ${session.token}`;
        }
        const ctrl = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        let res;
        try {
            res = await doFetch(at + path, {
                method,
                headers,
                body: body ? JSON.stringify(body) : undefined,
                ...(ctrl ? { signal: ctrl.signal } : {}),
            });
        } catch (e) {
            throw Object.assign(new Error(`Serveur Compte Kaolu injoignable (${e.message || e})`), { unreachable: true });
        } finally {
            if (timer) clearTimeout(timer);
        }
        let data = null;
        try {
            data = await res.json();
        } catch {
            data = null;
        }
        if (res.status === 401 && auth && session) {
            session = null;
            if (db && db.settings) await db.settings.set('kaona:session', null).catch(() => {});
        }
        if (!res.ok) {
            const code = (data && data.code) || '';
            const scoped = Object.hasOwn(SCOPE_TEXT, code) && session && session.user && session.user.email;
            const msg = scoped ? L(SCOPE_TEXT[code]) : (data && data.error) || `Erreur HTTP ${res.status}`;
            throw Object.assign(new Error(msg), { status: res.status, data });
        }
        return data;
    }

    async function callLanBridge(path, body) {
        // Les passerelles du réseau local (adresses fixes) ne répondent pas : chaque appel attendait
        // pour rien, et l'appairage traînait 20 s. Tout passe par kaona-api.
        if (!LAN_PAIR_BRIDGES.length) return null;
        const results = await Promise.allSettled(
            LAN_PAIR_BRIDGES.map(async (bridgeUrl) => {
                const res = await doFetch(bridgeUrl + path, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                    body: JSON.stringify(body || {}),
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
        );
        for (const r of results) {
            if (r.status === 'fulfilled' && r.value) return r.value;
        }
        return null;
    }

    const me = () => (session && session.user ? { ...session.user, signedInAt: session.signedInAt } : null);
    const getRawSession = () => (session ? { ...session } : null);
    const setRawSession = async (newSess) => {
        if (newSess && newSess.token && newSess.user) {
            session = newSess;
            if (db && db.settings) await db.settings.set('kaona:session', session).catch(() => {});
        }
        return me();
    };

    return {
        baseUrl: base,
        getRawSession,
        setRawSession,
        async load() {
            if (!db || !db.settings) return null;
            const saved = await db.settings.get('kaona:session', null).catch(() => null);
            if (saved && saved.token && saved.user) {
                session = saved;
            } else {
                session = null;
            }
            return me();
        },
        isSignedIn: () => !!(session && session.token && session.user),
        me,

        // Step 1: Send 6-digit code by email
        async requestMagicLink(email) {
            const clean = String(email || '').trim().toLowerCase();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) {
                throw new Error('Adresse e-mail invalide.');
            }
            const r = await call('POST', '/v1/auth/magic-link', {
                body: { email: clean },
                auth: false,
            });
            return {
                ok: true,
                email: clean,
                expiresInMinutes: r.expiresInMinutes || 15,
                devCode: r.devCode || null,
            };
        },

        // Step 2: Verify 6-digit code and open session
        async verify({ email, code, token, device = 'Kaona Video Android' } = {}) {
            const body = token
                ? { token, device }
                : {
                      email: String(email || '').trim().toLowerCase(),
                      code: String(code || '').replace(/\s+/g, ''),
                      device,
                  };
            const r = await call('POST', '/v1/auth/magic-link/verify', { body, auth: false });
            session = {
                token: r.token,
                user: r.user,
                expiresAt: r.expiresAt,
                signedInAt: Date.now(),
            };
            if (db && db.settings) await db.settings.set('kaona:session', session);
            return me();
        },

        // Sign in via another device (shows XXXX-XXXX code on Google TV or mobile)
        async startDeviceSignIn({ device = 'Kaona Video (Google TV)' } = {}) {
            let code = '';
            let pollToken = '';
            let expiresAt = Date.now() + 5 * 60 * 1000;
            let interval = 2;
            // Un code que kaona-api ne connaît pas ne pourrait jamais être validé : pas de code fabriqué ici.
            // `app` : la session ouverte est celle de Kaolu Player (Vidéo en est une partie ; la liste des applis de
            // kaona-api ne connaît que ce nom), pas la clé entière du compte.
            const r = await call('POST', '/v1/auth/device-code', { body: { device, app: 'kaona-player' }, auth: false });
            code = r.code;
            pollToken = r.pollToken;
            expiresAt = r.expiresAt;
            interval = r.interval || 2;
            // Also register on the LAN Pairing Bridge so smartphone pairing works with or without Kaolu Account email login
            await callLanBridge('/kaona-pair/register', { code, device }).catch(() => {});
            return {
                code,
                pollToken,
                expiresAt,
                interval,
            };
        },

        async pollDeviceSignIn(pollToken, code = '') {
            // 1. Check LAN Pairing Bridge first (instant handoff of servers, Seerr & settings)
            if (code) {
                const lanRes = await callLanBridge('/kaona-pair/poll', { code }).catch(() => null);
                if (lanRes && !lanRes.pending && lanRes.bundle) {
                    const decrypted = await decryptSyncBundle(lanRes.bundle, normalizePairCode(code));
                    if (decrypted) {
                        if (decrypted.kaonaSession && decrypted.kaonaSession.token && decrypted.kaonaSession.user) {
                            await setRawSession(decrypted.kaonaSession);
                        }
                        return {
                            user: me() || { handle: 'Smartphone', email: 'Appairage direct' },
                            decryptedBundle: decrypted,
                        };
                    }
                }
            }
            // 2. Check Kaolu Account Cloud API (HTTPS — works from iOS, Android, Windows & macOS)
            if (pollToken && !String(pollToken).startsWith('local:')) {
                const r = await call('POST', '/v1/auth/device-code/poll', {
                    body: { pollToken },
                    auth: false,
                });
                if (r && !r.pending) {
                    if (r.token && r.user) {
                        session = {
                            token: r.token,
                            user: r.user,
                            expiresAt: r.expiresAt,
                            signedInAt: Date.now(),
                        };
                        if (db && db.settings) await db.settings.set('kaona:session', session);
                    }
                    let decrypted = null;
                    if (r.bundle && code) {
                        decrypted = await decryptSyncBundle(r.bundle, normalizePairCode(code));
                        if (decrypted && decrypted.kaonaSession && decrypted.kaonaSession.token && !session) {
                            await setRawSession(decrypted.kaonaSession);
                        }
                    }
                    return {
                        user: me() || { handle: 'iPhone / Smartphone', email: 'Synchronisation chiffrée' },
                        decryptedBundle: decrypted,
                    };
                }
            }
            return null;
        },

        // Approve another device (Google TV) from this smartphone (iOS / Android)
        async lookupDeviceCode(code) {
            const clean = formatPairCode(code);
            if (normalizePairCode(clean).length !== 8) {
                throw new Error('Le code d’appairage doit comporter 8 caractères (ex: ABCD-EFGH).');
            }
            try {
                return await call('POST', '/v1/auth/device-code/lookup', {
                    body: { code: clean },
                    auth: !!session,
                });
            } catch (err) {
                if (err.status === 404) throw new Error('Code inconnu ou expiré : demandez un nouveau code sur l’autre appareil.');
                throw err;
            }
        },

        async approveDeviceCode(code, fullSyncPayload = null) {
            const clean = formatPairCode(code);
            const norm = normalizePairCode(clean);
            if (norm.length !== 8) {
                throw new Error('Code d’appairage invalide (8 caractères attendus).');
            }
            let encryptedBundle = null;
            if (fullSyncPayload) {
                encryptedBundle = await encryptSyncBundle(
                    {
                        ...fullSyncPayload,
                        kaonaSession: session || null,
                        pushedAt: Date.now(),
                    },
                    norm
                );
            }

            // 1. Send over HTTPS to Kaolu Account API (/v1/auth/device-code/approve with encrypted bundle — works with or without Kaolu Account email login!)
            let cloudApproved = null;
            if (session && encryptedBundle) {
                const userKey = `${session.user.id}:kaona-video-vault:${session.user.email}`;
                const vaultBundle = await encryptSyncBundle(fullSyncPayload, userKey);
                await this.putSettings({
                    'video:tvPairBundle': { v: encryptedBundle, at: Date.now() },
                    ...(vaultBundle ? { 'video:syncVault': { v: vaultBundle, at: Date.now() } } : {}),
                }).catch(() => {});
            }
            try {
                cloudApproved = await withAccess(() => call('POST', '/v1/auth/device-code/approve', {
                    body: { code: clean, bundle: encryptedBundle },
                    auth: !!session,
                }));
            } catch (err) {
                if (err.status === 404) throw new Error('Code inconnu ou expiré : demandez un nouveau code sur l’autre appareil.');
                throw err;
            }
            return cloudApproved;
        },

        async signOut() {
            if (session) {
                try {
                    await call('POST', '/v1/auth/logout');
                } catch {
                    /* ignore network error on logout */
                }
            }
            session = null;
            if (db && db.settings) await db.settings.set('kaona:session', null);
        },

        // Synchronized Sources (/v1/me/sources)
        async listSources() {
            if (!session) return [];
            const list = await call('GET', '/v1/me/sources');
            return Array.isArray(list) ? list : [];
        },

        async putSource(source) {
            if (!session) return { sent: 0 };
            const clean = publicSource(source);
            if (!clean) return { sent: 0 };
            await call('PUT', `/v1/me/sources/${encodeURIComponent(clean.id)}`, { body: clean });
            return { sent: 1, id: clean.id };
        },

        async forgetSource(id) {
            if (!session || !id) return { sent: 0 };
            await call('DELETE', `/v1/me/sources/${encodeURIComponent(id)}`);
            return { sent: 1 };
        },

        // Kaona Connect (/v1/connect) : présence, les autres appareils, les ordres, la boîte de réception
        // (src/app/kconnect.js). La boîte est lue en attente longue (25 s côté serveur).
        async connectPresence(deviceId, body) {
            if (!session) return null;
            return call('PUT', `/v1/connect/devices/${encodeURIComponent(deviceId)}`, { body, timeoutMs: 15000 });
        },
        async connectLeave(deviceId) {
            if (!session) return { ok: true };
            return call('DELETE', `/v1/connect/devices/${encodeURIComponent(deviceId)}`, { timeoutMs: 8000 });
        },
        async connectDevices() {
            if (!session) return { devices: [] };
            return call('GET', '/v1/connect/devices', { timeoutMs: 15000 });
        },
        async connectCommand({ from, to, cmd, args }) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/connect/commands', { body: { from, to, cmd, args }, timeoutMs: 15000 });
        },
        async connectInbox(deviceId, { after = 0, wait = false } = {}) {
            if (!session) return { seq: after, commands: [] };
            const q = `?after=${encodeURIComponent(after)}${wait ? '&wait=1' : ''}`;
            return call('GET', `/v1/connect/inbox/${encodeURIComponent(deviceId)}${q}`, { timeoutMs: wait ? 35000 : 15000 });
        },

        // Synchronized Settings (/v1/me/settings)
        async getSettings() {
            if (!session) return { values: {} };
            return call('GET', '/v1/me/settings');
        },

        async putSettings(values) {
            if (!session || !values || typeof values !== 'object') return { values: {} };
            return call('PUT', '/v1/me/settings', { body: { values } });
        },

        // Whether this Jellyfin is kaona-api's own: the open route asked with a made-up token (nas-probe.js reads the
        // refusal). Without the session, and none is opened nor changed.
        async askJellyfin({ serverId, token } = {}) {
            await call('POST', '/v1/auth/jellyfin', { body: { serverId, token }, auth: false });
        },

        // The profile: the Jellyfin account of the network drive opens its Kaolu Account (made the first
        // time, without an e-mail for the family). kaona-api checks the token with its own
        // Jellyfin and never keeps it. Another server's id is refused (400).
        async signInWithJellyfin({ serverId, token, device = 'Kaona Video', localServerId = '' } = {}) {
            const r = await call('POST', '/v1/auth/jellyfin', { body: { serverId, token, device }, auth: false });
            session = {
                token: r.token,
                user: r.user,
                expiresAt: r.expiresAt,
                signedInAt: Date.now(),
                jellyfin: { ...r.jellyfin, localServerId },
            };
            await persist();
            return me();
        },

        // « Relier mon e-mail » : signed in with the account that has the e-mail, its
        // Jellyfin user is linked to it (the account made for it alone merges in).
        async linkJellyfin({ serverId, token, localServerId = '' } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const r = await call('POST', '/v1/auth/jellyfin', { body: { serverId, token } });
            session = { ...session, user: r.user, jellyfin: { ...r.jellyfin, localServerId } };
            await persist();
            return me();
        },

        jellyfin: () => (session && session.jellyfin ? { ...session.jellyfin } : null),

        // Whether this account is the administrator, as GET /v1/auth/me says it: { isAdmin: true | false }, or isAdmin
        // null when the answer does not say (then resolveAccountAdmin uses the answer kept for this account, or no).
        // `isAdmin` at the top, in `user`, or `features.admin`.
        async accountRole() {
            if (!session) return { isAdmin: null };
            const { token } = session;
            const r = await call('GET', '/v1/auth/me');
            access = { token, admin: adminAccessOf(r), request: r && typeof r.canRequest === 'boolean' ? r.canRequest : null };
            return { isAdmin: adminOf(r) };
        },
        // Whether this session opens the administration, as the last answer said it (adminAccess): true, false, or null
        // when it did not say (an older kaona-api): the role alone decides then.
        adminAccess: () => (session && session.token === access.token ? access.admin : null),
        // Whether this account may ask for a film or a series, decided by kaona-api only: its last answer, else the one
        // kept on this device for the same account, else no (adminDecision).
        canRequest(store = defaultAdminStore()) {
            const me = session && session.user;
            const account = me && (me.id || me.handle || me.email) ? String(me.id || me.handle || me.email) : '';
            try {
                const kept = store ? store.getItem(VIDEO_REQUEST_KEY) : null;
                const d = adminDecision({ isAdmin: session && session.token === access.token ? access.request : null, kept, account });
                if (store && d.keep === '') store.removeItem(VIDEO_REQUEST_KEY);
                else if (store && d.keep !== null && d.keep !== kept) store.setItem(VIDEO_REQUEST_KEY, d.keep);
                return d.allowed;
            } catch {
                return !!account && session.token === access.token && access.request === true;
            }
        },
        // The administrator role of this account, decided by kaona-api only (resolveAccountAdmin): true or false.
        async accountAdmin(store) {
            return resolveAccountAdmin({ kaona: this, ...(store !== undefined ? { store } : {}) });
        },

        // The profile's preferences in Kaona Video (audio and subtitle languages, forced, black bars,
        // the HDR metadata kept).
        async getProfilePrefs() {
            if (!session) return null;
            return call('GET', '/v1/me/profile-prefs');
        },

        async putProfilePrefs(prefs) {
            if (!session || !prefs || typeof prefs !== 'object') return null;
            return call('PUT', '/v1/me/profile-prefs', { body: prefs });
        },

        // A profile asks the admin for a better version of a film: an issue in Seerr, through kaona-api.
        async requestBetterQuality({ tmdbId, title = '' } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/video/qualite', { body: { tmdbId, title } });
        },

        // A YouTube search through kaona-api (youtube.js: its key, its quota), for « Vidéos en ligne ».
        async youtubeSearch(q) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/youtube/search', { body: { q } });
        },

        // What the profile watches now (kaona-api profiles.js), for its friends; { playing: false } when it stops.
        async putWatching(body = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', '/v1/me/watching', { body });
        },

        // The profile's age limit (kaona-api kids.js): { maxAge: null } when it has none.
        async videoLimit() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/limite');
        },

        // A playback that failed (kaona-api admin-watch.js): for the admin's dashboard, nothing sensitive.
        async reportIncident(body = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/video/incident', { body });
        },

        // Another audio language or subtitles (type 'audio' | 'sous-titres'), asked the same way.
        async requestTrack({ tmdbId, title = '', type, lang } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/video/piste', { body: { tmdbId, title, type, lang } });
        },

        // Black bars (kaona-api, crop.js): where the picture is in an item's frame, read on the network drive;
        // asked with the profile's own Jellyfin token, which says it sees this item.
        async getCrop(itemId, jellyfinToken, source = '') {
            if (!session) return { status: 'indisponible' };
            const q = source ? `?source=${encodeURIComponent(source)}` : '';
            return call('GET', `/v1/video/recadrage/${encodeURIComponent(itemId)}${q}`, { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 15000 });
        },

        // Recommendations (kaona-api, recos.js and letterboxd.js): the profile's Letterboxd, its
        // thumbs, its lists (they can take a while the first time), a film asked for through Seerr.
        async getLetterboxd() {
            if (!session) return null;
            return call('GET', '/v1/me/letterboxd');
        },
        async putLetterboxd(username) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', '/v1/me/letterboxd', { body: { username: String(username || '') }, timeoutMs: 30000 });
        },
        // Letterboxd's export: its film lists alone ({ 'watched.csv': text, … }, the .zip opened
        // on the device), in place of the last import's; taken back with the second.
        async importLetterboxd(files) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/me/letterboxd/import', { body: { files }, timeoutMs: 60000 });
        },
        async forgetLetterboxdImport() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', '/v1/me/letterboxd/import');
        },
        // His friends' activity (kaona-api profiles.js feed): each Kaona user he follows, the last film he
        // logged (`film`: tmdbId, title, year, rating, poster, watchedOn) and his song (`listening`), as each allows.
        async friendsFeed() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/feed/friends', { timeoutMs: 20000 });
        },
        // What the people he follows on Letterboxd watched lately (kaona-api letterboxd-feed.js):
        // { username, error, partial, friends, items: [{ user, displayName, avatar, film }] }.
        async letterboxdFriendsFeed() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/letterboxd/friends-feed', { timeoutMs: 20000 });
        },
        // Trakt (kaona-api, trakt.js): linked by a code typed on trakt.tv/activate; then what Jellyfin
        // says the profile played goes to its Trakt history (syncTrakt, with the network drive's token).
        async getTrakt() {
            if (!session) return null;
            return call('GET', '/v1/me/trakt');
        },
        async linkTrakt() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/me/trakt/link', { timeoutMs: 20000 });
        },
        async pollTrakt() {
            if (!session) return null;
            return call('POST', '/v1/me/trakt/poll', { timeoutMs: 20000 });
        },
        async unlinkTrakt() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', '/v1/me/trakt', { timeoutMs: 20000 });
        },
        async syncTrakt(jellyfinToken) {
            if (!session || !jellyfinToken) return null;
            return call('POST', '/v1/me/trakt/sync', { headers: { 'X-Jellyfin-Token': String(jellyfinToken) }, timeoutMs: 120000 });
        },
        // Simkl (kaona-api, simkl.js): the same as Trakt, by a code typed on simkl.com/pin.
        async getSimkl() {
            if (!session) return null;
            return call('GET', '/v1/me/simkl');
        },
        async linkSimkl() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/me/simkl/link', { timeoutMs: 20000 });
        },
        async pollSimkl() {
            if (!session) return null;
            return call('POST', '/v1/me/simkl/poll', { timeoutMs: 20000 });
        },
        async unlinkSimkl() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', '/v1/me/simkl', { timeoutMs: 20000 });
        },
        async syncSimkl(jellyfinToken) {
            if (!session || !jellyfinToken) return null;
            return call('POST', '/v1/me/simkl/sync', { headers: { 'X-Jellyfin-Token': String(jellyfinToken) }, timeoutMs: 120000 });
        },
        // MDBList (kaona-api, mdblist.js): the same, by a code typed on mdblist.com/oauth/device.
        async getMdblist() {
            if (!session) return null;
            return call('GET', '/v1/me/mdblist');
        },
        async linkMdblist() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/me/mdblist/link', { timeoutMs: 20000 });
        },
        async pollMdblist() {
            if (!session) return null;
            return call('POST', '/v1/me/mdblist/poll', { timeoutMs: 20000 });
        },
        async unlinkMdblist() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', '/v1/me/mdblist', { timeoutMs: 20000 });
        },
        async syncMdblist(jellyfinToken) {
            if (!session || !jellyfinToken) return null;
            return call('POST', '/v1/me/mdblist/sync', { headers: { 'X-Jellyfin-Token': String(jellyfinToken) }, timeoutMs: 120000 });
        },
        async getVotes() {
            if (!session) return { votes: [] };
            return call('GET', '/v1/video/votes');
        },
        async putVote(tmdbId, { vote, title = '', year = null } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', `/v1/video/votes/${encodeURIComponent(tmdbId)}`, { body: { vote, title, year } });
        },
        async getRecommendations() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/recommandations', { timeoutMs: 120000 });
        },
        // Le journal Letterboxd : ses derniers films (fiche TMDB, place sur le lecteur réseau), puis tous ses films vus.
        async getLetterboxdDiary() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/letterboxd', { timeoutMs: 60000 });
        },
        // « Mon journal » (journal.js de kaona-api) : tous ses films vus, avec le jeton Jellyfin du
        // profil pour ses films du lecteur réseau vus jusqu'au bout ; un film marqué vu, noté, aimé ou retiré ;
        // la fiche d'un film, sur le lecteur réseau ou non.
        async getJournal(jellyfinToken = '') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/journal', { headers: jellyfinToken ? { 'X-Jellyfin-Token': String(jellyfinToken) } : {}, timeoutMs: 60000 });
        },
        async markFilm(tmdbId, body = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', `/v1/video/journal/${encodeURIComponent(tmdbId)}`, { body });
        },
        // Les fonds Unsplash d'un thème (kaona-api, wallpapers.js ; la clé reste sur le lecteur réseau).
        async getWallpapers(theme = 'nature') {
            if (!session) return { theme, photos: [] };
            return call('GET', `/v1/video/fonds?theme=${encodeURIComponent(theme)}`);
        },

        // « Prochainement » : les films et séries qui sortent bientôt (kaona-api, upcoming.js), pour tous.
        async getUpcoming() {
            if (!session) return { movies: [], series: [] };
            return call('GET', '/v1/video/prochainement');
        },

        // La fiche d'une série (recherche, Mes demandes) : résumé, saisons avec ce que le lecteur réseau en a, etc.
        async getSerie(tmdbId) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', `/v1/video/serie/${encodeURIComponent(tmdbId)}`, { timeoutMs: 30000 });
        },
        // La page d'un acteur ou d'un réalisateur : qui c'est, ses films et séries, ce que le lecteur réseau en a.
        async getPerson(personId) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', `/v1/video/personne/${encodeURIComponent(personId)}`, { timeoutMs: 30000 });
        },
        // « Partager » (kaona-api messages.js, la même route que Kaona Music) : un lien public, ou une carte envoyée à
        // une personne suivie ; la carte est nettoyée encore par le serveur.
        async shareLink(card) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/share', { body: { card } });
        },
        async sendMessage(handle, { text = '', card = null } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return withAccess(() => withTerms(() => call('POST', `/v1/messages/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`, { body: { ...(text ? { text } : {}), ...(card ? { card } : {}) } })));
        },
        // « À voir » (kaona-api towatch.js) : kind 'film' | 'series'.
        async toWatch() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/a-voir');
        },
        async putToWatch(kind, tmdbId, body = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', `/v1/video/a-voir/${encodeURIComponent(kind)}/${encodeURIComponent(tmdbId)}`, { body });
        },
        async removeToWatch(kind, tmdbId) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', `/v1/video/a-voir/${encodeURIComponent(kind)}/${encodeURIComponent(tmdbId)}`);
        },
        // « À découvrir » (Kaona Swipe, kaona-api swipe) : le paquet du jour du profil, et un geste sur une carte.
        // Pas encore en service (404) : null, la rubrique se cache sans rien dire.
        // `more` (30 nov.) : un lot de plus pour aujourd'hui, fait après ses gestes du jour ; `have` : les cartes que
        // l'appli a encore à montrer. Un serveur d'avant ignore les deux et rend le paquet du jour.
        async swipeDeck(mode = 'video', jellyfinToken = '', { more = false, have = null } = {}) {
            if (!session) return null;
            const extra = more ? `&more=1${Number.isFinite(Number(have)) && have !== null ? `&have=${Math.max(0, Math.floor(Number(have)))}` : ''}` : '';
            try {
                return await call('GET', `/v1/swipe/paquet?mode=${mode === 'music' ? 'music' : 'video'}${extra}`, { headers: jellyfinToken ? { 'X-Jellyfin-Token': String(jellyfinToken) } : {}, timeoutMs: 20000 });
            } catch (e) {
                if (e && e.status === 404) return null;
                throw e;
            }
        },
        async swipeGesture(mode, id, action, jellyfinToken = '') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/swipe/geste', { body: { mode: mode === 'music' ? 'music' : 'video', id: String(id), action }, headers: jellyfinToken ? { 'X-Jellyfin-Token': String(jellyfinToken) } : {}, timeoutMs: 15000 });
        },
        async follows() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/me/follows');
        },
        // « Soirée film à deux » (lot 6, kaona-api duo.js, les mêmes routes que Kaona Music) : l'invitation (un film
        // et une heure), la réponse, « prêt » (le film trouvé et chargé ici), la lecture partagée, la fin.
        // duoRead : une attente longue (25 s au plus côté serveur) d'une version au-dessus de `after`.
        async duoStart(handle, { film = null, startAt = 0 } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const body = { with: String(handle || '').replace(/^@/, '') };
            if (film) Object.assign(body, { film, startAt: Number(startAt) || 0 });
            return withTerms(() => call('POST', '/v1/duo', { body }));
        },
        async duoAnswer(id, accept) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/duo/${encodeURIComponent(id)}/answer`, { body: { accept: !!accept } });
        },
        async duoEnd(id) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', `/v1/duo/${encodeURIComponent(id)}`);
        },
        async duoReady(id, { ready = false, hasFilm = true } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', `/v1/duo/${encodeURIComponent(id)}/ready`, { body: { ready: !!ready, hasFilm: !!hasFilm } });
        },
        async duoPlayback(id, state = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', `/v1/duo/${encodeURIComponent(id)}/playback`, { body: state || {} });
        },
        async duoRead(id, { after = 0, wait = false } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const qs = `?after=${encodeURIComponent(Number(after) || 0)}${wait ? '&wait=1' : ''}`;
            return call('GET', `/v1/duo/${encodeURIComponent(id)}${qs}`, { timeoutMs: wait ? 35000 : 15000 });
        },
        async myDuos() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/me/duo');
        },
        async getFilm(tmdbId) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', `/v1/video/film/${encodeURIComponent(tmdbId)}`, { timeoutMs: 30000 });
        },
        // « Demander » avec le choix de la version (l'administrateur) : les versions que le serveur trouve,
        // puis celle choisie (un numéro de cette recherche) ; kaona-api redemande le rôle à chaque appel.
        // kaona-api garde la réponse dix minutes : `fresh` la redemande.
        async searchVersions(tmdbId, jellyfinToken, { fresh = false } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/video/versions/${encodeURIComponent(tmdbId)}/recherche${fresh ? '?fresh=1' : ''}`, { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 170000 });
        },
        async grabVersion(tmdbId, jellyfinToken, { searchId, n } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/video/versions/${encodeURIComponent(tmdbId)}`, { body: { searchId, n }, headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 70000 });
        },
        // Les versions d'une saison de série, vues par tout profil relié ; l'administrateur en choisit une.
        async searchSerieVersions(tmdbId, season, jellyfinToken, { fresh = false } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/video/versions/serie/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/recherche${fresh ? '?fresh=1' : ''}`, { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 170000 });
        },
        async grabSerieVersion(tmdbId, jellyfinToken, { searchId, n } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/video/versions/serie/${encodeURIComponent(tmdbId)}`, { body: { searchId, n }, headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 70000 });
        },
        // Une demande du profil sans source, relancée dans une autre qualité (un profil de qualité de Seerr).
        async retargetRequest(requestId, profileId) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/video/demandes/${encodeURIComponent(requestId)}/qualite`, { body: { profileId }, timeoutMs: 60000 });
        },
        // Tout film ou série de TMDB (la recherche de Seerr) : q, genre, type (movie, tv), tri ; pour tout profil
        // du serveur Jellyfin relié.
        async searchTitles(params = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
            const ask = () => call('GET', `/v1/video/recherche${qs ? `?${qs}` : ''}`, { timeoutMs: 15000 });
            const started = Date.now();
            try {
                return await ask();
            } catch (err) {
                // Une connexion qui échoue aussitôt (réseau changé, appli à peine revenue) : un second essai, un seul.
                // Une réponse du serveur, même une erreur, ou une longue attente n'en ont pas.
                if (!err.unreachable || Date.now() - started > 5000) throw err;
                await new Promise((r) => setTimeout(r, 700));
                return ask();
            }
        },
        // « Mes demandes » : les demandes du profil à Seerr et l'avancement de chaque téléchargement.
        async myRequests() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/demandes', { timeoutMs: 20000 });
        },
        // L'avancement d'une demande (request-progress.js) : { tmdbId, type, title, stage, progress (0 à 1), leftGb,
        // sizeGb, etaSec, speedMBs, problem, episodes }, stage : attente, telechargement, rangement, disponible,
        // probleme ou inconnu.
        // Le jeton Jellyfin du profil : kaona-api redemande son appartenance au lecteur réseau à chaque appel.
        async requestProgress({ tmdb, type = 'movie', jellyfinToken = '' } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', `/v1/video/demandes/progression?tmdb=${encodeURIComponent(tmdb)}&type=${type === 'tv' ? 'tv' : 'movie'}`, { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 15000 });
        },
        // Les demandes du profil qui avancent encore (même forme), la plus récente en tête.
        async requestsInProgress(jellyfinToken = '') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/demandes/en-cours', { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 15000 });
        },
        // Le mode fluide (Smooth 60 i/s, app/smooth.js) : le lecteur réseau interpole le film en 60 i/s et le sert en HLS.
        // Le jeton Jellyfin du serveur du film prouve qu'il est bien celui du lecteur réseau (kaona-api refuse tout autre
        // serveur) ; la session Kaolu Account part en plus quand il y en a une. Réponse : { sid, playlist (URL HLS
        // signée), state (URL signée), expiresAt, startPosition, generation, downscaled, sourceFps, outFps, audioIndex… } ;
        // erreurs { error, code } : occupe (503), dv5 et deja-fluide (422), fichier-absent et « smooth indisponible »
        // (404), 403. Le code HTTP est dans `err.status`, le corps dans `err.data`. Le saut rend la même forme.
        async smoothStart({ itemId, mediaSourceId = '', position = 0, audioIndex = null, jellyfinToken = '', serverId = '' } = {}) {
            return call('POST', '/v1/video/smooth', {
                body: { itemId, mediaSourceId, position: Math.max(0, Number(position) || 0), audioIndex: audioIndex == null ? null : Number(audioIndex), ...(serverId ? { serverId } : {}) },
                headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') },
                timeoutMs: 30000,
            });
        },
        // L'avancement : { status, speed, fps, secondsAhead, segmentsReady, encodedSeconds, paused }. L'URL est signée : rien d'autre à joindre.
        async smoothState(stateUrl) {
            return call('GET', '', { at: String(stateUrl || ''), auth: false, timeoutMs: 8000 });
        },
        async smoothSeek(sid, position, jellyfinToken = '') {
            return call('POST', `/v1/video/smooth/${encodeURIComponent(sid)}/seek`, {
                body: { position: Math.max(0, Number(position) || 0) },
                headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') },
                timeoutMs: 20000,
            });
        },
        async smoothStop(sid, jellyfinToken = '') {
            return call('DELETE', `/v1/video/smooth/${encodeURIComponent(sid)}`, { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 8000 });
        },
        // La télé du salon (kaona-api tv.js, l'administrateur seulement) : son état, ses réglages, et allumer,
        // éteindre, le volume, l'entrée, « Allumer la box ». Le lecteur réseau parle à la télé ; la clé d'appairage y reste.
        async tvState(jellyfinToken = '') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/tv', { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 20000 });
        },
        async tvSettings(body, jellyfinToken = '') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('PUT', '/v1/video/tv', { body, headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: 20000 });
        },
        // « appairer » attend que la demande soit acceptée sur la télé (une minute), « box » que la télé s'allume.
        async tvAct(action, body = {}, jellyfinToken = '') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', `/v1/video/tv/${encodeURIComponent(action)}`, { body, headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs: action === 'appairer' ? 80000 : 45000 });
        },
        // Les télés de chaque profil (kaona-api tv.js, 8 déc. : /v1/me/tv), la Télécommande de tous : rangées
        // sur le compte, jamais pilotées par le lecteur réseau. Rien n'y est écrit sans un geste de l'utilisateur
        // (tv-profiles.js) : POST ajoute toujours une télé, PUT ne change que les champs envoyés, et
        // `ifUpdatedAt` refuse en 409 une écriture partie d'une version changée ailleurs.
        async myTvs() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/me/tv', { timeoutMs: 15000 });
        },
        async addTv(fields) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('POST', '/v1/me/tv', { body: fields || {}, timeoutMs: 15000 });
        },
        async updateTv(id, fields, ifUpdatedAt) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const body = { ...(fields || {}) };
            if (ifUpdatedAt != null) body.ifUpdatedAt = ifUpdatedAt;
            return call('PUT', `/v1/me/tv/${encodeURIComponent(id)}`, { body, timeoutMs: 15000 });
        },
        async removeTv(id) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', `/v1/me/tv/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
        },
        // Le profil reprend sa demande tant que l'administrateur n'y a pas répondu.
        async cancelRequest(requestId) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('DELETE', `/v1/video/demandes/${encodeURIComponent(requestId)}`, { timeoutMs: 20000 });
        },
        // La découverte, comme l'accueil de Jellyseerr : liste (tendances, films-populaires, series-populaires,
        // films-a-venir, series-a-venir, genre, theme, studio, reseau, anime), type, id, tri, langue, decennie, note, page.
        async discover(params = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
            return call('GET', `/v1/video/decouvrir${qs ? `?${qs}` : ''}`, { timeoutMs: 20000 });
        },
        async discoverGenres() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/decouvrir/genres', { timeoutMs: 20000 });
        },
        // Les thèmes (mots-clés de TMDB : Noël, histoires vraies…), ceux de la saison en tête.
        async discoverThemes() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/decouvrir/themes', { timeoutMs: 30000 });
        },
        async discoverBrands() {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', '/v1/video/decouvrir/marques', { timeoutMs: 30000 });
        },
        // Ce qu'une demande peut choisir : les qualités de Seerr (ses profils de qualité) et les saisons.
        async requestOptions(tmdbId, type = 'movie') {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', `/v1/video/demande/options?tmdbId=${encodeURIComponent(tmdbId)}&type=${type === 'tv' ? 'tv' : 'movie'}`, { timeoutMs: 15000 });
        },
        // Un film, ou une série (mediaType « tv », ses saisons choisies, toutes sinon) : demandé à Seerr au
        // nom du profil, dans la qualité choisie (serverId + profileId), celle de Seerr sinon.
        async requestFilm({ tmdbId, mediaType, seasons, serverId, profileId } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            const body = { tmdbId };
            if (mediaType === 'tv') body.mediaType = 'tv';
            if (mediaType === 'tv' && Array.isArray(seasons) && seasons.length) body.seasons = seasons;
            if (Number.isInteger(serverId) && Number.isInteger(profileId)) Object.assign(body, { serverId, profileId });
            return call('POST', '/v1/video/demande', { body });
        },

        // The admin's routes (/admin/v1/*): their own port, on a private address.
        // Each call carries the Jellyfin token, which kaona-api asks Jellyfin about again.
        async admin(path, jellyfinToken, { method = 'GET', body, timeoutMs = 5000 } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            if (!adminBase) throw new Error('Adresse d’administration non réglée.');
            return call(method, path, { at: adminBase, body, headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs });
        },
        // The dashboard read by a VIP (or the admin when the admin port does not answer): /v1/video/vip/*, on the
        // public port, read only; kaona-api asks the role again at every call.
        async vip(path, jellyfinToken, { timeoutMs = 5000 } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call('GET', `/v1/video/vip${path}`, { headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs });
        },
        // L'Atelier sur le serveur (atelier-nas.js de kaona-api) : l'admin et les VIP, sur le port public.
        async vipAtelier(path, jellyfinToken, { method = 'GET', body, timeoutMs = 8000 } = {}) {
            if (!session) throw new Error('Connexion au Compte Kaolu requise.');
            return call(method, `/v1/video/vip/atelier${path}`, { body, headers: { 'X-Jellyfin-Token': String(jellyfinToken || '') }, timeoutMs });
        },
    };
}
