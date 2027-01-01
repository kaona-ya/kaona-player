// The client of kaona-api (dépôt kaona-ya/kaona-api). With a `baseUrl` it
// talks to the real API: a code sent by e-mail opens a session whose bearer
// token is kept in the device's settings. Without one it is the mock the app
// shipped with: signing in "works" at once and sync calls only count what they
// would have sent.
//
// Sources live on the account too, so a server added on one device is offered
// on the next (GET, PUT and DELETE /v1/me/sources). A source carries its
// address, its name and its user, never a password, a token or a salt: those
// stay on the device that typed them, and a new device asks for the password
// once.

import { t } from '../app/i18n.js';
import { pageFetch } from '../sources/answering.js';
import { ACCOUNT_NAME } from '../config/brand.js';

// Errors kaona-api names by a code (its moderation.js): their words in the app's language.
const CODE_TEXT = { filtered: 'mod.filtered', suspended: 'mod.suspended' };

// Refused for the kind of session (opened by a device code, by a media server, for one app): signing in by e-mail opens
// it. An account without an address reads the server's own words, which name its way in.
const SCOPE_TEXT = { code_scope: 'access.code', media_scope: 'access.media', app_scope: 'access.app' };
export const isScopeRefusal = (e) => !!e && Object.hasOwn(SCOPE_TEXT, e.code || '');

export const SOURCE_FIELDS = ['id', 'kind', 'name', 'url', 'username', 'addedAt', 'key', 'spare'];

/// What may travel to the account about a source, and nothing else: an address typed as
/// `http://user:password@host/` loses its `user:password@`.
export function publicSource(source) {
    const out = {};
    for (const k of SOURCE_FIELDS) if (source[k] !== undefined && source[k] !== null) out[k] = source[k];
    if (typeof out.url === 'string') out.url = withoutUserinfo(out.url);
    return out;
}

/// An address without its `user:password@`; anything that is not an address is left as it is.
export function withoutUserinfo(url) {
    let u;
    try { u = new URL(url); } catch { return url; }
    if (!u.username && !u.password) return url;
    u.username = '';
    u.password = '';
    return u.href;
}

/// A control or format character (bidi overrides, zero-width marks), or a
/// line separator: refused in a name shown to the user.
export const HIDDEN_CHARS = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/// The arguments of Kaona Connect's 'jellyfinQuickConnect' as kaona-api
/// checks them (src/connect.js cleanQuickConnectArgs, the same rules: the
/// mock refuses what the API refuses): the server's own Id, the https
/// address used, the Quick Connect code, the device's name, the Jellyfin
/// user of the account's source. Null otherwise.
export function cleanQuickConnectArgs(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const { key = '', url = '', code, name = '', user = '' } = raw;
    if (typeof key !== 'string' || typeof url !== 'string' || typeof code !== 'string' || typeof name !== 'string' || typeof user !== 'string') return null;
    if (key && !/^[A-Za-z0-9-]{1,64}$/.test(key)) return null;
    if (!/^\d{6,10}$/.test(code)) return null;
    const label = name.trim();
    if (label.length > 60 || HIDDEN_CHARS.test(label)) return null;
    const who = user.trim();
    if (who.length > 200 || HIDDEN_CHARS.test(who)) return null;
    if (url) {
        if (url.length > 300 || !/^https:\/\//i.test(url) || /[\s?#]/.test(url)) return null;
        let u;
        try { u = new URL(url); } catch { return null; }
        if (u.protocol !== 'https:' || u.username || u.password) return null;
    }
    if (!key && !url) return null;
    return { key, url, code, name: label, user: who };
}

export function createKaonaClient({ db, baseUrl = '', accountStore, fetchImpl } = {}) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    return base ? createHttpClient({ db, base, fetchImpl }) : createMockClient({ db, accountStore });
}

// ----- the real one ----------------------------------------------------------

/// `?a=1&b=2` of the values given (empty ones left out), each encoded.
const query = (params) => {
    const parts = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    return parts.length ? '?' + parts.join('&') : '';
};

const LOGOUT_MS = 8000;

function createHttpClient({ db, base, fetchImpl }) {
    const doFetch = fetchImpl || pageFetch;
    let session = null; // { token, user: { id, email, handle }, expiresAt }

    async function call(method, path, { body, auth = true, jam = '', bearer = '' } = {}) {
        const headers = { Accept: 'application/json' };
        const sent = auth && !bearer && !jam && session ? session.token : '';
        if (body) headers['Content-Type'] = 'application/json';
        if (auth && session) headers.Authorization = `Bearer ${session.token}`;
        // A session not kept yet (verify with hold): its own token, sent only for its own logout.
        if (bearer) headers.Authorization = `Bearer ${bearer}`;
        // Jam Kaona: the room's own token, never the account's session.
        if (jam) headers.Authorization = `Jam ${jam}`;
        let res;
        try {
            res = await doFetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
        } catch (e) {
            throw new Error(t('kaonaClient.serverDown', { msg: e.message || e }));
        }
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        // The session died on the server (expired, revoked): forgotten here too. Not on the word of a request sent
        // with an earlier one, nor while this page closes it itself.
        if (res.status === 401 && sent && session && session.token === sent && !closing) await sessionEnded();
        if (!res.ok) {
            const code = data && typeof data.code === 'string' ? data.code : '';
            const byEmail = !!(session && session.user && session.user.email);
            const key = CODE_TEXT[code] || (byEmail && Object.hasOwn(SCOPE_TEXT, code) ? SCOPE_TEXT[code] : '');
            throw Object.assign(new Error(key ? t(key) : (data && data.error) || t('kaonaClient.http', { status: res.status })), { status: res.status, data, code });
        }
        return data;
    }

    let closing = false; // signing out, or the account being erased: what is refused meanwhile says nothing
    let onEnded = null;
    async function forgetSession() {
        session = null;
        scToken = null;
        spToken = null;
        features = null; // what this account may see and its terms: not the next one's
        await db.settings.set('kaona:session', null);
        await db.settings.set(FEATURES_KEY, null).catch(() => {});
    }
    async function sessionEnded() {
        await forgetSession();
        if (onEnded) onEnded();
    }
    /// A session closed on the server, by its own token. An answer that never comes holds nothing up.
    async function logout(token) {
        let timer = 0;
        const late = new Promise((resolve) => { timer = setTimeout(resolve, LOGOUT_MS); });
        try { await Promise.race([call('POST', '/v1/auth/logout', { auth: false, bearer: token }), late]); } catch { /* it expires anyway */ } finally { clearTimeout(timer); }
    }

    const me = () => (session ? { ...session.user, signedInAt: session.signedInAt, mock: false } : null);

    // What this account may see (GET /v1/auth/me, Lucas, 30 Nov.): Spotify only for the accounts kaona-api names
    // (its API in development mode takes five). Kept in the settings (kaona:features) so that a start offline hides
    // it the same; signed out: nothing. A kaona-api without `features` (older): as before, Spotify for all.
    let features = null;
    let termsHook = null;
    let accessHook = null;
    const FEATURES_KEY = 'kaona:features';
    // A verified sign-in becomes this device's session.
    // Another account than the device's (account-switch.js): asked about first; refused, that session is closed and
    // nothing changes; accepted, it is kept for the next start only, this page never has it.
    let accountGate = null;
    let restart = null;
    async function installSession(r) {
        const next = { token: r.token, user: r.user, expiresAt: r.expiresAt, signedInAt: Date.now() };
        const verdict = accountGate ? await accountGate(r.user) : 'keep';
        if (verdict === 'refuse') {
            await logout(r.token);
            throw Object.assign(new Error(t('kaonaClient.accountKept')), { code: 'account_kept' });
        }
        if (verdict === 'restart') {
            closing = true;
            try {
                if (session) await logout(session.token);
                await db.settings.set(FEATURES_KEY, null).catch(() => {});
                await db.settings.set('kaona:session', next);
            } catch (e) { closing = false; throw e; }
            restart();
            return new Promise(() => {});
        }
        session = next;
        await db.settings.set('kaona:session', session);
        features = null; // a new session: its own features and terms, never the last account's
        await db.settings.set(FEATURES_KEY, null).catch(() => {});
        await refreshAccount().catch(() => {});
        return me();
    }

    async function refreshAccount() {
        if (!session) return null;
        const r = await call('GET', '/v1/auth/me');
        // admin: isAdmin of the answer (top level, `user` or `features.admin`); null when kaona-api does not say it
        // (the app then keeps the value it last had for this account, else no: spotify-admin.js).
        const admin = !r || typeof r !== 'object' ? null
            : typeof r.isAdmin === 'boolean' ? r.isAdmin
            : r.user && typeof r.user.isAdmin === 'boolean' ? r.user.isAdmin
            : r.features && typeof r.features.admin === 'boolean' ? r.features.admin : null;
        // access: adminAccess of the answer, whether this very session opens the administration; null from an older kaona-api.
        const access = r && typeof r.adminAccess === 'boolean' ? r.adminAccess : null;
        features = { spotify: r && r.features ? !!r.features.spotify : true, suspended: !!(r && r.suspended), terms: (r && r.terms) || null, admin, access, at: Date.now() };
        await db.settings.set(FEATURES_KEY, features).catch(() => {});
        return features;
    }
    // The terms of use before a message : shown by the app even when kaona-api
    // does not demand them. Before the first write, `terms.accepted` of GET /v1/auth/me (kept in
    // kaona:features once accepted); not accepted → the hook (terms-gate.js), then POST /v1/me/terms. A kaona-api
    // without `terms` (older), or the check failing: the write goes on, the server decides. And still, a write
    // refused for them (terms_required: a newer version) shows them, then the same call again, once.
    async function termsAccepted({ version, url }) {
        if (!(await termsHook({ version, url }))) throw Object.assign(new Error(t('mod.termsLead')), { status: 403, code: 'terms_declined' });
        const r = await call('POST', '/v1/me/terms', { body: { version } });
        features = { ...(features || { spotify: false, unknown: true }), terms: (r && typeof r.accepted === 'boolean') ? r : { version, accepted: true } };
        await db.settings.set(FEATURES_KEY, features).catch(() => {});
    }
    async function termsBeforeWriting() {
        if (!termsHook || !session) return;
        if (features && features.terms && features.terms.accepted === true) return;
        let terms = null;
        try { terms = (await refreshAccount()).terms; } catch { return; }
        if (!terms || terms.accepted !== false) return;
        await termsAccepted({ version: Number(terms.version) || 1, url: terms.url });
    }
    async function withTerms(fn) {
        await termsBeforeWriting();
        try { return await fn(); } catch (e) {
            if (e && e.code === 'terms_required' && termsHook) {
                await termsAccepted({ version: (e.data && e.data.termsVersion) || 1, url: e.data && e.data.termsUrl });
                return fn();
            }
            throw e;
        }
    }

    // Something he asked for, refused for the kind of session: the hook signs him in by e-mail on the same account
    // (session-access.js), then the same call again, once. Never around a call the app makes by itself, nor around the
    // account's deletion, which asks again (deleteAccountFlow).
    async function withAccess(fn) {
        try { return await fn(); } catch (e) {
            if (!isScopeRefusal(e) || !(await signInForAccess(e))) throw e;
            return fn();
        }
    }
    async function signInForAccess(e) {
        if (!accessHook || !session || !session.user || !session.user.email) return false;
        return (await accessHook({ code: e.code, text: e.message })) === true;
    }

    // SoundCloud through the account: the access token kaona-api hands out,
    // kept in memory until a minute before it expires; one request at a time.
    let scToken = null;
    let scTokenLoading = null;
    let spToken = null;
    let spTokenLoading = null;
    let ytStatus = null; // { at, value }
    const needSession = () => { if (!session) throw new Error(t('kaonaClient.needSession')); };

    return {
        kind: 'http',
        baseUrl: base,
        async load() {
            session = await db.settings.get('kaona:session', null);
            if (session && !session.token) session = null;
            features = session ? await db.settings.get(FEATURES_KEY, null).catch(() => null) : null;
            return me();
        },
        /** The account's features as last known: { spotify }; signed out or never read: Spotify off. */
        features: () => (session ? (features || { spotify: false, unknown: true }) : { spotify: false }),
        /** Whether this account is the administrator (GET /v1/auth/me): true, false, or null when not said. */
        isAdmin: () => (session && features && typeof features.admin === 'boolean' ? features.admin : null),
        /** Whether this session opens the administration: adminAccess when kaona-api says it, isAdmin otherwise. */
        adminAccess() { return session && features && typeof features.access === 'boolean' ? features.access : this.isAdmin(); },
        refreshAccount,
        /** The terms of use (GET /v1/me/terms) and their acceptance (POST /v1/me/terms). */
        async terms() { needSession(); return call('GET', '/v1/me/terms'); },
        async acceptTerms(version) { needSession(); const r = await call('POST', '/v1/me/terms', { body: { version } }); features = { ...(features || { spotify: false, unknown: true }), terms: r }; await db.settings.set(FEATURES_KEY, features).catch(() => {}); return r; },
        /** « Signaler » (POST /v1/report): { kind: 'message'|'profile', handle, messageId?, reason, details?, block? }. */
        async report(body) { needSession(); return call('POST', '/v1/report', { body: { ...body, handle: String(body.handle || '').replace(/^@/, '') } }); },
        /** What shows the terms when a message is refused for them: async ({ version, url }) → accepted? */
        setTermsHook(fn) { termsHook = typeof fn === 'function' ? fn : null; },
        /** What signs in again by e-mail when an action is refused for the kind of session: async ({ code, text }) → done? */
        setAccessHook(fn) { accessHook = typeof fn === 'function' ? fn : null; },
        /** The same, from a button beside a list that could not be read (`e`: its refusal). */
        signInForAccess,
        /** What is asked before another account takes this device (account-switch.js), and what starts the page again. */
        setAccountGate(gate, onRestart) { accountGate = gate; restart = onRestart; },
        /** `fn()`: the session ended on the server's word, already forgotten here (never this page's own sign-out). */
        onSessionEnded(fn) { onEnded = fn; },
        isSignedIn: () => !!session,
        me,

        // Step one: a code goes to the mailbox (and a link, equivalent).
        async requestMagicLink(email) {
            const clean = String(email || '').trim().toLowerCase();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new Error(t('kaonaClient.invalidEmail'));
            const r = await call('POST', '/v1/auth/magic-link', { body: { email: clean }, auth: false });
            return { ok: true, mock: false, email: clean, expiresInMinutes: r.expiresInMinutes, devCode: r.devCode || null };
        },
        // Step two: the code typed in the app, or the token carried by the link.
        // hold (the sign-in link): the session is not installed, so nothing of this device
        // can leave for that account while the user is asked; { user, keep(), drop() } (drop logs it out).
        async verify({ email, code, token, device, hold = false } = {}) {
            const body = token ? { token, device } : { email: String(email || '').trim().toLowerCase(), code: String(code || '').replace(/\s+/g, ''), device };
            const r = await call('POST', '/v1/auth/magic-link/verify', { body, auth: false });
            if (hold) {
                return {
                    user: r.user || null,
                    keep: () => installSession(r),
                    drop: () => logout(r.token),
                };
            }
            return installSession(r);
        },
        // Signing in from a device already signed in (kaona-api src/pairing.js):
        // the new device shows the code and polls, the other one approves it.
        // `app`: the session opened is Kaolu Player's own (kaona-api's list of apps), not the account's whole key.
        async startDeviceSignIn({ device } = {}) {
            const r = await call('POST', '/v1/auth/device-code', { body: { device, app: 'kaona-player' }, auth: false });
            return { code: r.code, pollToken: r.pollToken, expiresAt: r.expiresAt, interval: r.interval || 2 };
        },
        // null while nobody approved; the user once signed in (410 when expired).
        async pollDeviceSignIn(pollToken) {
            const r = await call('POST', '/v1/auth/device-code/poll', { body: { pollToken }, auth: false });
            if (r.pending) return null;
            return installSession(r);
        },
        async lookupDeviceCode(code) {
            if (!session) throw new Error(t('kaonaClient.signInFirst'));
            return call('POST', '/v1/auth/device-code/lookup', { body: { code } });
        },
        async approveDeviceCode(code) {
            if (!session) throw new Error(t('kaonaClient.signInFirst'));
            return withAccess(() => call('POST', '/v1/auth/device-code/approve', { body: { code } }));
        },
        async signOut() {
            closing = true;
            try {
                if (session) await logout(session.token);
                await forgetSession();
            } finally { closing = false; }
        },
        /// The account's signed-in devices (kaona-api): GET /v1/me/sessions
        /// → [{ id, device, createdAt, lastSeenAt, expiresAt, scope, current }], never a token;
        /// null when this kaona-api has no such route yet (404).
        async sessions() {
            needSession();
            try { return (await call('GET', '/v1/me/sessions')).sessions || []; } catch (e) { if (e.status === 404) return null; throw e; }
        },
        /// One of them signed out (DELETE /v1/me/sessions/<id>); this device's own: signed out here too.
        async closeSession(id) {
            needSession();
            return withAccess(() => call('DELETE', `/v1/me/sessions/${encodeURIComponent(String(id || ''))}`));
        },
        /// « Déconnecter partout ailleurs » (DELETE /v1/me/sessions): every session but this one → { revoked }.
        async closeOtherSessions() {
            needSession();
            return withAccess(() => call('DELETE', '/v1/me/sessions'));
        },
        /// « Supprimer mon compte » (App Store 5.1.1(v)): the account and
        /// everything of it on kaona-api (DELETE /v1/me), then signed out
        /// here. What this device holds (its library, its settings) stays.
        async deleteAccount() {
            needSession();
            closing = true;
            let r;
            try {
                r = await call('DELETE', '/v1/me');
                await forgetSession();
            } catch (e) {
                closing = false;
                if (e.status === 401 && session) await sessionEnded();
                throw e;
            }
            closing = false;
            return r;
        },

        // SoundCloud: POST, GET and DELETE /v1/soundcloud/link, GET /v1/soundcloud/token.
        async soundcloudStatus() {
            if (!session) return { configured: true, linked: false, user: null, signedOut: true };
            return call('GET', '/v1/soundcloud/link');
        },
        async soundcloudLink({ returnTo } = {}) {
            needSession();
            return withAccess(() => call('POST', '/v1/soundcloud/link', { body: returnTo ? { returnTo } : {} }));
        },
        async soundcloudUnlink() {
            needSession();
            scToken = null;
            return withAccess(() => call('DELETE', '/v1/soundcloud/link'));
        },
        async soundcloudToken({ force = false } = {}) {
            needSession();
            if (!force && scToken && scToken.expiresAt - Date.now() > 60000) return scToken;
            if (!scTokenLoading) {
                scTokenLoading = call('GET', '/v1/soundcloud/token')
                    .then((t) => { scToken = t; return t; })
                    .finally(() => { scTokenLoading = null; });
            }
            return scTokenLoading;
        },

        // Spotify: POST, GET and DELETE /v1/spotify/link, GET /v1/spotify/token.
        async spotifyStatus() {
            if (!session) return { configured: true, linked: false, user: null, signedOut: true };
            return call('GET', '/v1/spotify/link');
        },
        async spotifyLink({ returnTo } = {}) {
            needSession();
            return withAccess(() => call('POST', '/v1/spotify/link', { body: returnTo ? { returnTo } : {} }));
        },
        async spotifyUnlink() {
            needSession();
            spToken = null;
            return withAccess(() => call('DELETE', '/v1/spotify/link'));
        },
        async spotifyToken({ force = false } = {}) {
            needSession();
            if (!force && spToken && spToken.expiresAt - Date.now() > 60000) return spToken;
            if (!spTokenLoading) {
                spTokenLoading = call('GET', '/v1/spotify/token')
                    .then((t) => { spToken = t; return t; })
                    .finally(() => { spTokenLoading = null; });
            }
            return spTokenLoading;
        },

        // YouTube through the account: GET /v1/youtube/status, POST /v1/youtube/search.
        // The status is asked once every five minutes at most.
        async youtubeStatus({ force = false } = {}) {
            if (!session) return { configured: false, remaining: 0, signedOut: true };
            if (!force && ytStatus && Date.now() - ytStatus.at < 300000) return ytStatus.value;
            const value = await call('GET', '/v1/youtube/status');
            ytStatus = { at: Date.now(), value };
            return value;
        },
        async youtubeSearch({ q, force = false } = {}) {
            needSession();
            try {
                const r = await call('POST', '/v1/youtube/search', { body: { q, ...(force ? { force: true } : {}) } });
                if (ytStatus) ytStatus.value = { ...ytStatus.value, remaining: r.remaining };
                return r;
            } catch (e) {
                if (/n'est pas configuré/.test(e.message || '')) { ytStatus = { at: Date.now(), value: { configured: false, remaining: 0 } }; e.status = 503; }
                throw e;
            }
        },

        // GET /v1/youtube/channel: a channel's latest uploads (« Chaînes YouTube », yt-channels.js), by its id or
        // its @handle, newest first with their lengths: { channel: { id, name, handle, thumb }, videos, complete }.
        async youtubeChannel({ id = '', handle = '', max = 300, force = false } = {}) {
            needSession();
            const q = new URLSearchParams();
            if (id) q.set('id', id); else q.set('handle', handle);
            q.set('max', String(max));
            if (force) q.set('force', '1');
            return call('GET', '/v1/youtube/channel?' + q.toString());
        },

        // POST /v1/ingest/listens
        async syncListens(listens) {
            if (!session || !listens.length) return { sent: 0 };
            // With its artist, title and album: kaona-api scrobbles them (Last.fm, ListenBrainz).
            const r = await call('POST', '/v1/ingest/listens', { body: { listens: listens.map((l) => ({ trackId: l.trackId, ctxKey: l.ctxKey, startedAt: l.startedAt, msPlayed: l.msPlayed, durationMs: l.durationMs, ...(l.artist ? { artist: l.artist, title: l.title, album: l.album || '' } : {}) })) } });
            return { sent: listens.length, accepted: r.accepted };
        },
        // PUT/DELETE /v1/me/likes/track/:id. `snapshot` ({ title, artist, album?, cover? }, lot 4): only for a heart
        // given or taken by his own gesture (library.js toggleLike), sent as the body: kaona-api writes the « a liké »
        // of his friends' activity from it (and takes it back on an unlike). Without one, no body, as before.
        async syncLike(trackId, liked, snapshot = null) {
            if (!session) return { sent: 0 };
            const body = snapshot && typeof snapshot === 'object' && snapshot.title ? snapshot : null;
            await call(liked ? 'PUT' : 'DELETE', `/v1/me/likes/track/${encodeURIComponent(trackId)}`, body ? { body } : {});
            return { sent: 1, trackId, liked };
        },
        // Hearts and listens read back from the account (src/app/account-history.js).
        // They are kept under each device's own song ids: every device says what its
        // rows are (GET/PUT /v1/me/source-rows, `row id -> prefix`, no address and no
        // secret), and an id of any install finds its song again. A kaona-api from
        // before these routes answers 404 to the first one: nothing else is asked.
        async getSourceRows() { needSession(); return call('GET', '/v1/me/source-rows'); },
        async putSourceRows({ rows }) { needSession(); return call('PUT', '/v1/me/source-rows', { body: { rows } }); },
        // GET /v1/me/likes -> [{ trackId, liked, updatedAt }]
        async listLikes() { needSession(); return call('GET', '/v1/me/likes'); },
        // PUT /v1/me/likes { likes: [{ trackId, liked, at }] }: hearts with their own time, the newest kept.
        async putLikes(likes) { needSession(); return call('PUT', '/v1/me/likes', { body: { likes } }); },
        // GET /v1/me/listens?after=<cursor> -> { listens: [{ id, trackId, … }], next, more }, oldest first.
        async listListens({ after = 0, limit = 500 } = {}) { needSession(); return call('GET', '/v1/me/listens' + query({ after: String(after), limit })); },
        // « Historique Kaona » (kaona-api listen-history.js) : l'historique du compte, ses imports fondus sans
        // doublons (history-import.js lit les fichiers sur l'appareil), son export. Un kaona-api d'avant ces
        // routes répond 404 : l'appelant le dit et n'insiste pas.
        // GET /v1/me/history?cursor=<c>|before=<ms> → { listens, next, cursor } : `cursor` (celui de la page d'avant) prime.
        async historyPage({ before = 0, cursor = '', limit = 100 } = {}) { needSession(); return call('GET', '/v1/me/history' + query({ ...(cursor ? { cursor: String(cursor) } : before ? { before: String(before) } : {}), limit })); },
        async historySummary() { needSession(); return call('GET', '/v1/me/history/summary'); },
        async historyExport() { needSession(); return call('GET', '/v1/me/history/export'); },
        async historyImports() { needSession(); return call('GET', '/v1/me/history/imports'); },
        async historyImportStart({ origin, label = '' }) { needSession(); return call('POST', '/v1/me/history/imports', { body: { origin, label } }); },
        async historyImportAdd(id, listens) { needSession(); return call('POST', `/v1/me/history/imports/${encodeURIComponent(id)}`, { body: { listens } }); },
        async historyImportUndo(id) { needSession(); return call('DELETE', `/v1/me/history/imports/${encodeURIComponent(id)}`); },
        // Ses statistiques calculées sur l'historique (kaona-api listen-stats.js, lot 2) : les formes de
        // /v1/lastfm/stats, days et recent (`source: 'kaona'`). `tz` : -getTimezoneOffset() de l'appareil.
        // Statistiques et Profil les lisent par listen-source.js, Last.fm en secours.
        async historyStats({ period = 'overall', tz = 0 } = {}) { needSession(); return call('GET', '/v1/me/history/stats' + query({ period, tz: String(tz) })); },
        async historyDays({ tz = 0, offset = 0 } = {}) { needSession(); return call('GET', '/v1/me/history/days' + query({ tz: String(tz), ...(offset ? { offset: String(offset) } : {}) })); },
        async historyRecent({ page = 1 } = {}) { needSession(); return call('GET', '/v1/me/history/recent' + query({ page: String(page) })); },

        async listSources() { return session ? call('GET', '/v1/me/sources') : []; },

        // Kaona Connect (/v1/connect): presence, the others, orders, the inbox.
        async connectPresence(deviceId, body) { needSession(); return call('PUT', `/v1/connect/devices/${encodeURIComponent(deviceId)}`, { body }); },
        async connectLeave(deviceId) { if (!session) return { ok: true }; return call('DELETE', `/v1/connect/devices/${encodeURIComponent(deviceId)}`); },
        async connectDevices({ after, wait } = {}) { needSession(); return call('GET', '/v1/connect/devices' + (wait ? `?after=${encodeURIComponent(after)}&wait=1` : '')); },
        async connectCommand({ from, to, cmd, args }) { needSession(); return call('POST', '/v1/connect/commands', { body: { from, to, cmd, args } }); },
        // Listening together (/v1/together): a room for a SharePlay session,
        // its songs shared as they come, closed at the end. The Jellyfin token
        // goes to kaona-api only, never to the guest.
        async togetherOpen({ serverId, token, tracks }) { needSession(); return call('POST', '/v1/together/rooms', { body: { serverId, token, tracks } }); },
        async togetherShare(roomId, tracks) { needSession(); return call('PUT', `/v1/together/rooms/${encodeURIComponent(roomId)}/tracks`, { body: { tracks } }); },
        async togetherClose(roomId) { if (!session) return { ok: true }; return call('DELETE', `/v1/together/rooms/${encodeURIComponent(roomId)}`); },
        // By a link (Android): the host's state for the guests, and the guest's
        // read of it (no session: the room's token, its own random id `g`).
        async togetherState(roomId, state) { needSession(); return call('PUT', `/v1/together/rooms/${encodeURIComponent(roomId)}/state`, { body: state }); },
        async togetherGuestState(roomId, token, g) { return call('GET', `/v1/together/rooms/${encodeURIComponent(roomId)}/state?t=${encodeURIComponent(token)}&g=${encodeURIComponent(g)}`, { auth: false }); },
        // Jam Kaona (/v1/jam, docs/JAM-KAONA.md): no Kaolu Account needed. The room opens with the
        // token of kaona-api's own Jellyfin (kept by kaona-api for the room's life, never sent to a guest),
        // then answers to its own host token (Authorization: Jam …), kept in memory only.
        async jamOpen({ serverId, token }) { return call('POST', '/v1/jam/rooms', { body: { serverId, token }, auth: false }); },
        async jamSync(roomId, hostToken, state) { return call('PUT', `/v1/jam/rooms/${encodeURIComponent(roomId)}`, { body: state, auth: false, jam: hostToken }); },
        async jamNewKey(roomId, hostToken) { return call('POST', `/v1/jam/rooms/${encodeURIComponent(roomId)}/key`, { auth: false, jam: hostToken }); },
        async jamRemoveGuest(roomId, hostToken, guestId) { return call('DELETE', `/v1/jam/rooms/${encodeURIComponent(roomId)}/guests/${encodeURIComponent(guestId)}`, { auth: false, jam: hostToken }); },
        async jamClose(roomId, hostToken) { return call('DELETE', `/v1/jam/rooms/${encodeURIComponent(roomId)}`, { auth: false, jam: hostToken }); },
        async connectInbox(deviceId, { after, wait } = {}) {
            needSession();
            const q = after !== undefined && after !== null ? `?after=${encodeURIComponent(after)}${wait ? '&wait=1' : ''}` : '';
            return call('GET', `/v1/connect/inbox/${encodeURIComponent(deviceId)}${q}`);
        },

        // Scrobbling through the account (/v1/scrobble, /v1/lastfm, /v1/listenbrainz).
        async scrobbleStatus() { needSession(); return call('GET', '/v1/scrobble/status'); },
        async scrobbleNow(meta) { if (!session) return {}; return call('POST', '/v1/scrobble/now', { body: meta }); },
        async lastfmLink({ returnTo } = {}) { needSession(); return withAccess(() => call('POST', '/v1/lastfm/link', { body: returnTo ? { returnTo } : {} })); },
        async lastfmUnlink() { needSession(); return withAccess(() => call('DELETE', '/v1/lastfm/link')); },
        // The whole Last.fm history, read by the account (Statistiques).
        async lastfmStats({ period = 'overall' } = {}) { needSession(); return call('GET', `/v1/lastfm/stats?period=${encodeURIComponent(period)}`); },
        // An artist's top songs and similar artists (Last.fm, through the server).
        async lastfmForgotten() { needSession(); return call('GET', '/v1/lastfm/forgotten'); },
        // Découvrir: his Last.fm friends as neighbours ({ user, neighbours: [{ user_name, similarity }], songs: { name: [...] } }).
        async lastfmNeighbours() { needSession(); return call('GET', '/v1/lastfm/neighbours'); },
        // His Last.fm friends and what each one plays ({ user, total, friends: [{ name, realname, image, url, track }] }).
        async lastfmFriends() { needSession(); return call('GET', '/v1/lastfm/friends'); },
        // What one Last.fm friend plays now (« Écouter avec »), and the friends' mix ({ tracks: [{ title, artist, from }] }).
        async lastfmFriendNow(name) { needSession(); return call('GET', '/v1/lastfm/friend-now?name=' + encodeURIComponent(name)); },
        async lastfmFriendsMix() { needSession(); return call('GET', '/v1/lastfm/friends-mix'); },
        // A Last.fm listener's public page, for the Hub ({ name, realname, url, image, country, playcount, registered,
        // artists: { month, overall }, tracks, recent }; 404: unknown or private).
        async lastfmUser(name) { needSession(); return call('GET', '/v1/lastfm/user' + query({ name: String(name || '') })); },
        // His own Last.fm scrobbles, newest first, 50 a page ({ user, page, pages, total, tracks: [{ title, artist, album, cover, url, live, at }] }).
        async lastfmRecent({ page = 1 } = {}) { needSession(); return call('GET', `/v1/lastfm/recent?page=${encodeURIComponent(page)}`); },
        // His scrobbles of the last 26 weeks counted per day, in the device's time zone (minutes east of UTC), with
        // each day's three artists most played ({ days, tops: { day: [[name, n]] }, offset, maxOffset, … }).
        // `offset`: so many 26 weeks back (0: the period ending today).
        async lastfmDays({ tz = 0, offset = 0 } = {}) { needSession(); return call('GET', `/v1/lastfm/days?tz=${encodeURIComponent(tz)}` + (offset ? `&offset=${encodeURIComponent(offset)}` : '')); },
        // His Letterboxd link ({ username, readAt, error, entries, import }).
        async letterboxdStatus() { needSession(); return call('GET', '/v1/me/letterboxd'); },
        // An artist's photo never a namesake's (kaona-api artist-photo.js, 8 Dec.): Deezer's artist who has one of
        // these songs or albums under that name, confirmed by them and by the account's own listens
        // ({ name, image, confirmed, by, source, deezerArtistId }; image null when nothing confirms him, a 503
        // when Deezer does not answer). Five titles and five albums at most (the route keeps no more).
        async artistPhoto(name, { titles = [], albums = [] } = {}) {
            needSession();
            const q = new URLSearchParams({ name: String(name || '') });
            for (const t of (titles || []).slice(0, 5)) if (t) q.append('title', String(t));
            for (const a of (albums || []).slice(0, 5)) if (a) q.append('album', String(a));
            return call('GET', `/v1/music/artist-photo?${q}`);
        },
        async lastfmArtist(name) { needSession(); return call('GET', `/v1/lastfm/artist?name=${encodeURIComponent(name)}`); },
        // The Kaolu Player profile (kaona-api profiles.js) and the video journal (journal.js, Letterboxd's too).
        async profile(handle) { needSession(); return call('GET', `/v1/u/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`); },
        async putProfile(body) {
            needSession();
            const r = await withAccess(() => call('PUT', '/v1/me/profile', { body }));
            // His @ changed (18 Nov.): the session keeps the new one, so #/profile and the links follow.
            if (r && r.self && r.handle && session && session.user && r.handle !== session.user.handle) {
                session = { ...session, user: { ...session.user, handle: r.handle } };
                await db.settings.set('kaona:session', session);
            }
            return r;
        },
        async follow(handle) { needSession(); return call('POST', `/v1/follow/${encodeURIComponent(handle)}`); },
        async unfollow(handle) { needSession(); return call('DELETE', `/v1/follow/${encodeURIComponent(handle)}`); },
        async answerFollower(handle, accept) { needSession(); return call('POST', `/v1/me/followers/${encodeURIComponent(handle)}`, { body: { accept: !!accept } }); },
        async follows() { needSession(); return call('GET', '/v1/me/follows'); },
        async searchPeople(q) { needSession(); return call('GET', '/v1/users/search' + query({ q: String(q || '') })); },
        async friendsFeed() { needSession(); return call('GET', '/v1/feed/friends'); },
        // « Partager » and the messages between members (kaona-api messages.js). A card: { kind, title, artist?, album?,
        // year?, cover?, ids?, items? }, cleaned again by the server (never a device's id nor a music server's cover).
        async shareLink(card) { needSession(); return call('POST', '/v1/share', { body: { card } }); },
        // A link's card (kaona://k/<code>): as public as its page, read signed in or not.
        async sharedCard(code) { return call('GET', `/v1/share/${encodeURIComponent(code)}`); },
        async sendMessage(handle, { text = '', card = null } = {}) { needSession(); return withAccess(() => withTerms(() => call('POST', `/v1/messages/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`, { body: { ...(text ? { text } : {}), ...(card ? { card } : {}) } }))); },
        async inbox() { needSession(); return call('GET', '/v1/me/inbox'); },
        async inboxUnread() { needSession(); return call('GET', '/v1/me/inbox/unread'); },
        async conversation(handle, { before = 0 } = {}) { needSession(); return call('GET', `/v1/me/conversations/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}` + (before ? query({ before }) : '')); },
        async markConversationRead(handle) { needSession(); return call('POST', `/v1/me/conversations/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}/read`); },
        async answerConversation(handle, accept) { needSession(); return withAccess(() => call('POST', `/v1/me/conversations/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}/answer`, { body: { accept: !!accept } })); },
        async block(handle) { needSession(); return withAccess(() => call('POST', `/v1/block/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`)); },
        async unblock(handle) { needSession(); return withAccess(() => call('DELETE', `/v1/block/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`)); },
        async blocks() { needSession(); return call('GET', '/v1/me/blocks'); },
        // A reaction to a message of the other one (an emoji, '' takes it back).
        async reactToMessage(handle, id, emoji) { needSession(); return withAccess(() => call('POST', `/v1/me/conversations/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}/messages/${encodeURIComponent(id)}/react`, { body: { emoji: emoji || '' } })); },
        // « À voir » of Kaona Video (kaona-api towatch.js): kind 'film' | 'series'.
        async toWatch() { needSession(); return call('GET', '/v1/video/a-voir'); },
        async putToWatch(kind, tmdbId, body) { needSession(); return call('PUT', `/v1/video/a-voir/${encodeURIComponent(kind)}/${encodeURIComponent(tmdbId)}`, { body }); },
        async removeToWatch(kind, tmdbId) { needSession(); return call('DELETE', `/v1/video/a-voir/${encodeURIComponent(kind)}/${encodeURIComponent(tmdbId)}`); },
        // The radios' journal (kaona-api radio-log.js): what passed while he listened, his alone.
        async radioLog({ before = 0, from = 0, to = 0, limit = 0 } = {}) { needSession(); const q = Object.fromEntries(Object.entries({ before, from, to, limit }).filter(([, v]) => v)); return call('GET', '/v1/me/radio-log' + (Object.keys(q).length ? query(q) : '')); },
        async putRadioLog(entries) { needSession(); return call('POST', '/v1/me/radio-log', { body: { entries } }); },
        // « Swipe du jour » (kaona-api swipe.js): the deck of the day, at most 15 cards, the same all day
        // (GET /v1/swipe/paquet?mode=music|video -> { date, total, remaining, cards }), and a gesture on one
        // (POST /v1/swipe/geste { mode, id, action: keep|skip|peek|undo } -> { ok, remaining }). A kaona-api
        // without them answers 404: the home's section stays hidden (swipe-view.js).
        // `more` (26 Nov.): one more batch added to the day's deck (a kaona-api without it gives the day's deck again).
        async swipeDeck(mode = 'music', { more = false, have } = {}) { needSession(); return call('GET', '/v1/swipe/paquet' + query({ mode, more: more ? 1 : undefined, have: more && Number.isFinite(have) ? have : undefined })); },
        async swipeGesture({ mode = 'music', id, action } = {}) { needSession(); return call('POST', '/v1/swipe/geste', { body: { mode, id: String(id || ''), action } }); },
        // A day of his journal and « Il y a un an » (kaona-api day.js): `tz` minutes to add to UTC.
        async day({ date, tz = 0 } = {}) { needSession(); return call('GET', '/v1/me/day' + query({ date, tz })); },
        async onThisDay({ date = '', tz = 0 } = {}) { needSession(); return call('GET', '/v1/me/on-this-day' + query(date ? { date, tz } : { tz })); },
        // The Hub: the other Kaona members, cut down to what each lets him see ({ people: [{ handle, name, avatar, bio,
        // counts, following, followsYou, listening, lastfm, topArtists }] }).
        async discoverProfiles() { needSession(); return call('GET', '/v1/profiles/discover'); },
        // Lot 4 (Social A): what two members like both (compat), the friends who listen to an artist, the Hub's
        // activity and its reactions. `before`: the feed's cursor (its `next`, given back as it came).
        async compat(handle) { needSession(); return call('GET', `/v1/compat/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`); },
        async compatLastfm(name) { needSession(); return call('GET', `/v1/compat/lastfm/${encodeURIComponent(String(name || ''))}`); },
        async artistFriends(name) { needSession(); return call('GET', '/v1/artist-friends' + query({ name: String(name || '') })); },
        async activityFeed({ scope = 'all', before = '' } = {}) { needSession(); return call('GET', '/v1/feed/activity' + query({ scope: scope === 'friends' ? 'friends' : 'all', before: before == null ? '' : String(before) })); },
        async reactActivity(id, emoji) { needSession(); return call('POST', `/v1/feed/activity/${encodeURIComponent(id)}/react`, { body: { emoji: emoji || '' } }); },
        // Lot 5 (Social B): listening together from a conversation (kaona-api duo.js; each one plays the song on his
        // own sources, the server only keeps who plays what, where and since when) and the shared playlists
        // (shared-playlists.js). `wait`: a long poll (up to 25 s) for a version above `after`.
        // Lot 6: a film night (`film`: { tmdbId, title, year, posterPath }, `startAt`: ms), and his state in Kaona Video.
        async duoStart(handle, { film = null, startAt = 0 } = {}) {
            needSession();
            const body = { with: String(handle || '').replace(/^@/, '') };
            if (film && typeof film === 'object') { body.film = film; body.startAt = Number(startAt) || 0; }
            return withTerms(() => call('POST', '/v1/duo', { body }));
        },
        async duoReady(id, { ready = false, hasFilm = false } = {}) { needSession(); return call('PUT', `/v1/duo/${encodeURIComponent(id)}/ready`, { body: { ready: !!ready, hasFilm: !!hasFilm } }); },
        async duoAnswer(id, accept) { needSession(); return call('POST', `/v1/duo/${encodeURIComponent(id)}/answer`, { body: { accept: !!accept } }); },
        async duoEnd(id) { needSession(); return call('DELETE', `/v1/duo/${encodeURIComponent(id)}`); },
        async duoPlayback(id, state) { needSession(); return call('PUT', `/v1/duo/${encodeURIComponent(id)}/playback`, { body: state || {} }); },
        async duoRead(id, { after = 0, wait = false } = {}) { needSession(); return call('GET', `/v1/duo/${encodeURIComponent(id)}` + query({ after: Number(after) || 0, wait: wait ? 1 : '' })); },
        async myDuos() { needSession(); return call('GET', '/v1/me/duo'); },
        async sharedPlaylists() { needSession(); return call('GET', '/v1/me/shared-playlists'); },
        async sharedPlaylist(id) { needSession(); return call('GET', `/v1/shared-playlists/${encodeURIComponent(id)}`); },
        async sharedCreate(handle, title = '') { needSession(); return withTerms(() => call('POST', '/v1/shared-playlists', { body: { with: String(handle || '').replace(/^@/, ''), ...(title ? { title: String(title) } : {}) } })); },
        async sharedAdd(id, items, at = null) { needSession(); return call('POST', `/v1/shared-playlists/${encodeURIComponent(id)}/items`, { body: { items: Array.isArray(items) ? items : [], ...(Number.isInteger(at) && at >= 0 ? { at } : {}) } }); },
        async sharedRemove(id, index, v) { needSession(); return call('DELETE', `/v1/shared-playlists/${encodeURIComponent(id)}/items/${encodeURIComponent(index)}` + query({ v })); },
        async sharedMove(id, from, to, v) { needSession(); return call('POST', `/v1/shared-playlists/${encodeURIComponent(id)}/move`, { body: { from, to, v } }); },
        async sharedRename(id, title) { needSession(); return call('PUT', `/v1/shared-playlists/${encodeURIComponent(id)}`, { body: { title: String(title || '') } }); },
        async sharedDelete(id) { needSession(); return call('DELETE', `/v1/shared-playlists/${encodeURIComponent(id)}`); },
        async videoJournal() { needSession(); return call('GET', '/v1/video/journal'); },
        // What he knows already (kaona-api known.js), read since `since`, and this device's names pushed.
        async getKnown({ since = 0 } = {}) { needSession(); return call('GET', `/v1/me/known?since=${encodeURIComponent(since)}`); },
        async putKnown(body) { needSession(); return call('POST', '/v1/me/known', { body }); },
        // The mixes made at night by kaona-api (its mixes.js): what is ready, each with its day;
        // the pool of his playlists ({ items: [{ ref, snapshot }] }) a device sends; made at once.
        async mixes() { needSession(); return call('GET', '/v1/me/mixes'); },
        async putMixPool(items) { needSession(); return call('PUT', '/v1/me/mix-pool', { body: { items } }); },
        async makeMixes() { needSession(); return call('POST', '/v1/me/mixes/make'); },
        async lastfmTrackSimilar({ artist, title }) { needSession(); return call('GET', `/v1/lastfm/track-similar?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`); },
        // « Suite automatique » through the account (kaona-api brainz.js, deezer.js):
        //   GET /v1/listenbrainz/similar  → { seed, similar: [{ title, artist, recording_mbid, score }] }
        //   GET /v1/listenbrainz/radio    → { via, tracks: [{ title, artist, recording_mbid }] }
        //   GET /v1/listenbrainz/peers    → { status: 'ready' | 'pending' | …, songs: [{ title, artist, near, … }] }
        //   GET /v1/deezer/similar        → { seed, radio: [{ title, artist }], related: [{ name }] }
        // Never a 404 for an unknown song: a 404 means this kaona-api has no such route yet.
        async listenbrainzSimilar({ artist, title, mbid } = {}) { needSession(); return call('GET', '/v1/listenbrainz/similar' + query({ artist, title, mbid })); },
        async listenbrainzRadio({ artist, mbid, mode } = {}) { needSession(); return call('GET', '/v1/listenbrainz/radio' + query({ artist, artist_mbid: mbid, mode })); },
        async listenbrainzPeers({ artist, title, artistMbid, recordingMbid, user } = {}) { needSession(); return call('GET', '/v1/listenbrainz/peers' + query({ artist, title, artist_mbid: artistMbid, recording_mbid: recordingMbid, user })); },
        // Songs like a song from a frontier model (kaona-api ai.js): the ones it has a key for, then one's picks.
        async aiProviders() { needSession(); return call('GET', '/v1/ai/providers'); },
        async aiSimilar({ provider, artist, title } = {}) { needSession(); return call('GET', '/v1/ai/similar' + query({ provider, artist, title })); },
        /// Songs like a song, from kaona-api's own index (similar.js): { seed, fans, gems }, each [{ title, artist,
        /// cover }]; seed null when it does not know the song. With its second index, also `songs`: all of them in one
        /// list, best first, each with `from` (['fans' | 'listeners' | 'gems']). A 403 for an account it is not open to.
        async similarSongs({ artist, title } = {}) { needSession(); return call('GET', '/v1/similar' + query({ artist, title })); },
        async deezerSimilar({ artist, title } = {}) { needSession(); return call('GET', '/v1/deezer/similar' + query({ artist, title })); },
        /// The same label, the same style (Discogs, kaona-api's token): { configured, seed, songs: [{ title, artist, by, label, style, year }] }.
        async discogsSimilar({ artist, title } = {}) { needSession(); return call('GET', '/v1/discogs/similar' + query({ artist, title })); },
        // Les crédits d'un album par Discogs (kaona-api discogs.js, le jeton reste sur le serveur) : credits.js les lit.
        async discogsCredits({ artist, album } = {}) { needSession(); return call('GET', '/v1/discogs/credits' + query({ artist, album })); },
        // Samples d'un titre et œuvres d'une personne (kaona-api music-links.js, relations de MusicBrainz).
        async musicSamples({ artist, title } = {}) { needSession(); return call('GET', '/v1/music/samples' + query({ artist, title })); },
        async musicPerson(mbid) { needSession(); return call('GET', '/v1/music/personne/' + encodeURIComponent(String(mbid || ''))); },
        /// Concerts near him (kaona-api concerts.js): his artists' names and the place go, nothing else.
        /// → { configured, sources, events: [{ id, artist, name, date, time, venue, city, country, lat, lng, distanceKm, url, source }], pending, limited, at }
        async concerts({ lat, lng, radiusKm, artists } = {}) { needSession(); return call('POST', '/v1/me/concerts', { body: { lat, lng, radiusKm, artists } }); },
        async listenbrainzLink(token) { needSession(); return withAccess(() => call('PUT', '/v1/listenbrainz/link', { body: { token } })); },
        async listenbrainzUnlink() { needSession(); return withAccess(() => call('DELETE', '/v1/listenbrainz/link')); },

        // Settings shared by the devices (/v1/me/settings).
        async getSettings() { return session ? call('GET', '/v1/me/settings') : { values: {} }; },
        async putSettings({ values }) { needSession(); return call('PUT', '/v1/me/settings', { body: { values } }); },

        // Kaona playlists on the account (/v1/me/playlists). A refused older
        // change throws with `status` 409 and the version in place.
        async listPlaylists() { return session ? call('GET', '/v1/me/playlists') : []; },
        async getPlaylist(id) { needSession(); return call('GET', `/v1/me/playlists/${encodeURIComponent(id)}`); },
        async putPlaylist(p) {
            needSession();
            return call('PUT', `/v1/me/playlists/${encodeURIComponent(p.id)}`, { body: { title: p.title, items: p.items, updatedAt: p.updatedAt } });
        },
        async deletePlaylist(id, at) { needSession(); return call('DELETE', `/v1/me/playlists/${encodeURIComponent(id)}?at=${Math.round(at || Date.now())}`); },
        // The album journal (album-journal.js, kaona-api music-journal.js): what the account
        // keeps since `since` (its own clock, `at` of the last answer), then this device's changes.
        async albumJournal({ since = 0 } = {}) { return session ? call('GET', '/v1/me/journal' + query({ since: since || undefined })) : { entries: [], at: 0 }; },
        async putAlbumJournal(entries) { needSession(); return call('PUT', '/v1/me/journal', { body: { entries } }); },
        async putSource(source) {
            if (!session) return { sent: 0 };
            const clean = publicSource(source);
            await call('PUT', `/v1/me/sources/${encodeURIComponent(clean.id)}`, { body: clean });
            return { sent: 1 };
        },
        async forgetSource(id) {
            if (!session) return { sent: 0 };
            await call('DELETE', `/v1/me/sources/${encodeURIComponent(id)}`);
            return { sent: 1 };
        },

        // What plays now, to pick it up on another device (GET/PUT /v1/me/now).
        async putNow(state) {
            if (!session) return { sent: 0 };
            await call('PUT', '/v1/me/now', { body: state });
            return { sent: 1 };
        },
        async getNow() {
            if (!session) return null;
            const r = await call('GET', '/v1/me/now');
            return (r && r.now) || null;
        },

        async counters() {
            if (!session) return { listens: null, likes: null, sources: 0 };
            const [sources, likes] = await Promise.all([call('GET', '/v1/me/sources'), call('GET', '/v1/me/likes')]);
            return { listens: null, likes: likes.filter((l) => l.liked).length, sources: sources.length };
        },
    };
}

// ----- the mock --------------------------------------------------------------

const mockHubs = new Map();
// Device sign-in codes waiting, shared by the mock clients of this page.
const mockPairings = new Map();
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const mockPairCode = () => Array.from({ length: 8 }, () => PAIR_ALPHABET[Math.floor(Math.random() * PAIR_ALPHABET.length)]).join('');
const mockPairKey = (code) => String(code || '').toUpperCase().replace(/[\s-]+/g, '');
const mockHub = (email) => { if (!mockHubs.has(email)) mockHubs.set(email, { devices: new Map(), commands: [], seq: 0, version: 0 }); return mockHubs.get(email); };

function createMockClient({ db, accountStore }) {
    let session = null;
    // The mock account: one list of sources per e-mail, kept in the device's
    // settings, or in an injected store so tests can share it between devices.
    const store = accountStore || {
        get: () => db.settings.get('kaona:mock:sources', {}),
        set: (value) => db.settings.set('kaona:mock:sources', value),
    };
    const bucket = async () => {
        const all = (await store.get()) || {};
        return { all, mine: all[session.email] || {} };
    };
    // Its playlists, beside the sources of the same account.
    const playlistsBucket = async () => {
        if (!session) throw new Error(t('kaonaClient.signInRequired'));
        const all = (await store.get()) || {};
        return all['#playlists:' + session.email] || {};
    };
    const savePlaylists = async (lists) => {
        const all = (await store.get()) || {};
        all['#playlists:' + session.email] = lists;
        await store.set(all);
    };

    return {
        kind: 'mock',
        baseUrl: '',
        async load() {
            session = await db.settings.get('kaona:session', null);
            if (session && session.token) session = null; // a real session on a mock client: ignore it
            return session;
        },
        isSignedIn: () => !!session,
        me: () => session,

        async requestMagicLink(email) {
            const clean = String(email || '').trim().toLowerCase();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new Error(t('kaonaClient.invalidEmail'));
            session = { email: clean, handle: clean.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'dreamer', signedInAt: Date.now(), mock: true };
            await db.settings.set('kaona:session', session);
            return { ok: true, mock: true, email: clean };
        },
        async verify({ hold = false } = {}) { return hold ? { user: session, keep: async () => session, drop: async () => {} } : session; },

        // The same pairing, between mock clients of this page (tests, demo).
        async startDeviceSignIn({ device } = {}) {
            const code = mockPairCode();
            const pollToken = 'mock-' + code;
            mockPairings.set(code, { device: device || 'Nouvel appareil', pollToken, email: null, expiresAt: Date.now() + 5 * 60 * 1000 });
            return { code: code.slice(0, 4) + '-' + code.slice(4), pollToken, expiresAt: Date.now() + 5 * 60 * 1000, interval: 2 };
        },
        async pollDeviceSignIn(pollToken) {
            const [code, p] = [...mockPairings].find(([, x]) => x.pollToken === pollToken) || [];
            if (!p || p.expiresAt <= Date.now()) throw Object.assign(new Error(t('kaonaClient.pairing.expired')), { status: 410 });
            if (!p.email) return null;
            mockPairings.delete(code);
            session = { email: p.email, handle: p.email.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'dreamer', signedInAt: Date.now(), mock: true };
            await db.settings.set('kaona:session', session);
            return session;
        },
        async lookupDeviceCode(code) {
            if (!session) throw new Error(t('kaonaClient.signInFirst'));
            const p = mockPairings.get(mockPairKey(code));
            if (!p || p.expiresAt <= Date.now()) throw Object.assign(new Error(t('kaonaClient.pairing.unknown')), { status: 404 });
            return { device: p.device, expiresAt: p.expiresAt, approved: !!p.email };
        },
        async approveDeviceCode(code) {
            const { device } = await this.lookupDeviceCode(code);
            mockPairings.get(mockPairKey(code)).email = session.email;
            return { ok: true, device };
        },

        // SoundCloud needs the real kaona-api: the demo has nowhere to keep the link.
        async soundcloudStatus() { return { configured: false, linked: false, user: null, demo: true }; },
        async soundcloudLink() { throw new Error(t('kaonaClient.needServer', { service: 'SoundCloud' })); },
        async soundcloudUnlink() { return { ok: true, linked: false }; },
        async soundcloudToken() { throw new Error(t('kaonaClient.needServer', { service: 'SoundCloud' })); },
        async spotifyStatus() { return { configured: false, linked: false, user: null, demo: true }; },
        async spotifyLink() { throw new Error(t('kaonaClient.needServer', { service: 'Spotify' })); },
        async spotifyUnlink() { return { ok: true, linked: false }; },
        async spotifyToken() { throw new Error(t('kaonaClient.needServer', { service: 'Spotify' })); },
        async youtubeStatus() { return { configured: false, remaining: 0, demo: true }; },
        // Concerts come from kaona-api's Ticketmaster key: the demo has no source of them.
        async concerts() { return { configured: false, sources: [], events: [], pending: 0, limited: false, demo: true, at: Date.now() }; },
        // No night here: no mix made ahead, the devices make their own.
        async mixes() { return { day: Math.floor(Date.now() / 86400000), mixes: {}, pool: null, demo: true }; },
        async putMixPool(items) { return { count: Array.isArray(items) ? items.length : 0, refused: 0, demo: true }; },
        async makeMixes() { return { day: Math.floor(Date.now() / 86400000), mixes: {}, pool: null, made: [], demo: true }; },
        async youtubeSearch() { throw Object.assign(new Error(t('kaonaClient.youtubeNeedsServer')), { status: 503 }); },
        // Messages and links need the real kaona-api: the demo has nobody to write to.
        async inbox() { return { conversations: [], demo: true }; },
        async inboxUnread() { return { count: 0, latestAt: 0, latest: null, demo: true }; },
        async shareLink() { throw Object.assign(new Error(`Partager demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async sendMessage() { throw Object.assign(new Error(`Partager demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        features: () => ({ spotify: false }),
        isAdmin: () => null,
        async refreshAccount() { return { spotify: false }; },
        async terms() { return { version: 1, accepted: true, demo: true }; },
        async acceptTerms(version) { return { version, accepted: true, demo: true }; },
        async report() { throw Object.assign(new Error(`Signaler demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        setTermsHook() {},
        async signOut() {
            session = null;
            await db.settings.set('kaona:session', null);
        },
        async deleteAccount() {
            session = null;
            await db.settings.set('kaona:session', null);
            return { ok: true, deleted: true, demo: true };
        },

        async syncListens(listens) {
            if (!session || !listens.length) return { sent: 0 };
            const n = (await db.settings.get('kaona:mock:listens', 0)) + listens.length;
            await db.settings.set('kaona:mock:listens', n);
            return { sent: listens.length };
        },
        async syncLike(trackId, liked) {
            if (!session) return { sent: 0 };
            const n = (await db.settings.get('kaona:mock:likes', 0)) + 1;
            await db.settings.set('kaona:mock:likes', n);
            return { sent: 1, trackId, liked };
        },
        // Lot 4: the demo has nobody to compare with, no friends, no activity.
        async compat(handle) { return { handle: String(handle || '').replace(/^@/, ''), score: null, artists: { score: null, shared: [], mine: 0, theirs: 0 }, films: { score: null, shared: [] }, hidden: [], demo: true }; },
        async compatLastfm(name) { return { lastfm: String(name || ''), score: null, artists: { score: null, shared: [], mine: 0, theirs: 0 }, films: null, hidden: [], demo: true }; },
        async artistFriends(name) { return { artist: String(name || ''), partial: false, friends: [], demo: true }; },
        async activityFeed() { return { items: [], now: [], next: null, demo: true }; },
        async reactActivity() { return { reactions: [], demo: true }; },
        // Lot 5: nobody to listen with nor to share a playlist with in the demo.
        async myDuos() { return { sessions: [], demo: true }; },
        async duoStart() { throw Object.assign(new Error(`Écouter ensemble demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async duoAnswer() { throw Object.assign(new Error(`Écouter ensemble demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async duoEnd() { return { ok: true, demo: true }; },
        async duoPlayback() { throw Object.assign(new Error(`Écouter ensemble demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async duoReady() { throw Object.assign(new Error(`Écouter ensemble demande un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async duoRead() { throw Object.assign(new Error(`Écouter ensemble demande un ${ACCOUNT_NAME.fr}`), { status: 404 }); },
        async sharedPlaylists() { return { playlists: [], demo: true }; },
        async sharedPlaylist() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 404 }); },
        async sharedCreate() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async sharedAdd() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async sharedRemove() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async sharedMove() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async sharedRename() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        async sharedDelete() { throw Object.assign(new Error(`Les playlists communes demandent un ${ACCOUNT_NAME.fr}`), { status: 503 }); },
        // The demo keeps no hearts and no listens to read back: it answers as a
        // kaona-api without the route does, and account-history.js asks no more.
        async getSourceRows() { throw Object.assign(new Error(t('kaonaClient.http', { status: 404 })), { status: 404 }); },
        // No deck in the demo: answered as a kaona-api without the route (the section stays hidden).
        async swipeDeck() { throw Object.assign(new Error(t('kaonaClient.http', { status: 404 })), { status: 404 }); },
        async swipeGesture() { throw Object.assign(new Error(t('kaonaClient.http', { status: 404 })), { status: 404 }); },

        async connectPresence(deviceId, body) {
            const hub = mockHub(session.email);
            const prev = hub.devices.get(deviceId);
            const state = { ...(body.state || {}) };
            if (!state.refs && prev && prev.state.refs) state.refs = prev.state.refs;
            hub.devices.set(deviceId, { id: deviceId, name: body.name || 'Appareil', kind: body.kind || 'web', state, ageMs: 0 });
            hub.version++;
            return { ok: true, version: hub.version };
        },
        async connectLeave(deviceId) { if (session) { const hub = mockHub(session.email); hub.devices.delete(deviceId); hub.version++; } return { ok: true }; },
        async connectDevices({ after, wait } = {}) {
            const hub = mockHub(session.email);
            // A short pause stands for the long poll when nothing changed.
            if (wait && Number(after) === hub.version) await new Promise((r) => setTimeout(r, 20));
            return { version: hub.version, devices: [...hub.devices.values()].map((d) => JSON.parse(JSON.stringify(d))) };
        },
        async connectCommand({ from, to, cmd, args }) {
            const hub = mockHub(session.email);
            if (!hub.devices.has(to)) throw Object.assign(new Error(t('kaonaClient.deviceOffline')), { status: 404 });
            let clean = args || {};
            if (cmd === 'jellyfinQuickConnect') {
                clean = cleanQuickConnectArgs(args);
                if (!clean) throw Object.assign(new Error(t('kaonaClient.badQuickConnect')), { status: 400 });
            }
            hub.commands.push({ seq: ++hub.seq, from, to, cmd, args: clean });
            return { ok: true, seq: hub.seq };
        },
        async connectInbox(deviceId, { after } = {}) {
            const hub = mockHub(session.email);
            const since = after === undefined || after === null ? hub.seq : Number(after);
            // The mock answers at once: a short pause stands for the long poll.
            if (after !== undefined && after !== null && !hub.commands.some((c) => c.to === deviceId && c.seq > since)) await new Promise((r) => setTimeout(r, 20));
            return { seq: Math.max(hub.seq, since), commands: hub.commands.filter((c) => c.to === deviceId && c.seq > since).map(({ seq, from, cmd, args }) => ({ seq, from, cmd, args })) };
        },

        async getSettings() {
            if (!session) return { values: {} };
            const all = (await store.get()) || {};
            return { values: JSON.parse(JSON.stringify(all['#settings:' + session.email] || {})) };
        },
        async putSettings({ values }) {
            if (!session) throw new Error(t('kaonaClient.signInRequired'));
            const all = (await store.get()) || {};
            const mine = all['#settings:' + session.email] || {};
            for (const [k, e] of Object.entries(values || {})) {
                // As kaona-api (settings.js): the personal YouTube key is the one secret kept (Lucas, 13 Nov.).
                if (/key|token|secret|password|session/i.test(k) && k !== 'youtube:key') throw Object.assign(new Error(t('kaonaClient.secretSetting', { key: k })), { status: 400 });
                if (!mine[k] || mine[k].at < e.at) mine[k] = { v: e.v, at: e.at };
            }
            all['#settings:' + session.email] = mine;
            await store.set(all);
            return { values: mine };
        },

        async listPlaylists() {
            if (!session) return [];
            const lists = await playlistsBucket();
            return Object.values(lists).map((p) => ({ id: p.id, title: p.title, count: p.items.length, updatedAt: p.updatedAt, deleted: !!p.deleted })).sort((a, b) => b.updatedAt - a.updatedAt);
        },
        async getPlaylist(id) {
            const p = (await playlistsBucket())[id];
            if (!p || p.deleted) throw Object.assign(new Error(t('kaonaClient.playlistNotFound')), { status: 404 });
            return { id: p.id, title: p.title, items: JSON.parse(JSON.stringify(p.items)), updatedAt: p.updatedAt };
        },
        async putPlaylist(p) {
            const lists = await playlistsBucket();
            const cur = lists[p.id];
            if (cur && (cur.deleted ? p.updatedAt <= cur.updatedAt : p.updatedAt < cur.updatedAt)) throw Object.assign(new Error(t('kaonaClient.newerVersion')), { status: 409, data: { updatedAt: cur.updatedAt, deleted: !!cur.deleted } });
            lists[p.id] = { id: p.id, title: p.title, items: JSON.parse(JSON.stringify(p.items)), updatedAt: p.updatedAt };
            await savePlaylists(lists);
            return { ok: true, updatedAt: p.updatedAt };
        },
        async deletePlaylist(id, at = Date.now()) {
            const lists = await playlistsBucket();
            const cur = lists[id];
            if (cur && !cur.deleted && cur.updatedAt > at) throw Object.assign(new Error(t('kaonaClient.changedElsewhere')), { status: 409, data: { updatedAt: cur.updatedAt, deleted: false } });
            lists[id] = { id, title: '', items: [], updatedAt: at, deleted: true };
            await savePlaylists(lists);
            return { ok: true };
        },

        // The album journal beside the playlists, per e-mail: the newest change wins, entry by entry.
        async albumJournal() {
            if (!session) return { entries: [], at: 0 };
            const all = (await store.get()) || {};
            return { entries: JSON.parse(JSON.stringify(Object.values(all['#journal:' + session.email] || {}))), at: Date.now() };
        },
        async putAlbumJournal(entries) {
            if (!session) throw new Error(t('kaonaClient.signInRequired'));
            const all = (await store.get()) || {};
            const mine = all['#journal:' + session.email] || {};
            for (const e of Array.isArray(entries) ? entries : []) {
                if (!e || typeof e.key !== 'string' || !Number.isFinite(e.updatedAt)) continue;
                if (!mine[e.key] || mine[e.key].updatedAt < e.updatedAt) mine[e.key] = JSON.parse(JSON.stringify(e));
            }
            all['#journal:' + session.email] = mine;
            await store.set(all);
            return { entries: JSON.parse(JSON.stringify((entries || []).map((e) => e && mine[e.key]).filter(Boolean))), at: Date.now() };
        },

        async listSources() {
            if (!session) return [];
            const { mine } = await bucket();
            return Object.values(mine).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
        },
        async putSource(source) {
            if (!session) return { sent: 0 };
            const clean = publicSource(source);
            if (!clean.id || !clean.url) throw new Error(t('kaonaClient.incompleteSource'));
            const { all, mine } = await bucket();
            mine[clean.id] = { ...(mine[clean.id] || {}), ...clean, updatedAt: Date.now() };
            all[session.email] = mine;
            await store.set(all);
            return { sent: 1 };
        },
        async forgetSource(id) {
            if (!session) return { sent: 0 };
            const { all, mine } = await bucket();
            delete mine[id];
            all[session.email] = mine;
            await store.set(all);
            return { sent: 1 };
        },

        // The mock keeps what plays next to the sources, per e-mail.
        async putNow(state) {
            if (!session) return { sent: 0 };
            const all = (await store.get()) || {};
            all['now:' + session.email] = { ...state, updatedAt: Date.now() };
            await store.set(all);
            return { sent: 1 };
        },
        async getNow() {
            if (!session) return null;
            const all = (await store.get()) || {};
            return all['now:' + session.email] || null;
        },

        // A day: only the radios kept here (the mock has no Last.fm, no films).
        async day({ date } = {}) {
            const from = new Date(date + 'T00:00:00').getTime();
            const r = await this.radioLog({ from, to: from + 86400000, limit: 300 });
            return { date, lastfm: false, tracks: [], films: [], radios: r.entries };
        },
        async onThisDay() { return { date: '', years: [] }; },
        // The radios' journal, per e-mail, as the server keeps it: newest first, once per minute and radio.
        async radioLog({ before = 0, from = 0, to = 0, limit = 200 } = {}) {
            if (!session) return { entries: [] };
            const all = (await store.get()) || {};
            const list = (all['#radio:' + session.email] || []).filter((e) => (!before || e.at < before) && (!to || e.at < to) && (!from || e.at >= from));
            return { entries: JSON.parse(JSON.stringify(list.slice(0, Math.min(limit || 200, 500)))) };
        },
        async putRadioLog(entries) {
            if (!session) throw new Error(t('kaonaClient.signInRequired'));
            const all = (await store.get()) || {};
            const mine = all['#radio:' + session.email] || [];
            const seen = new Set(mine.map((e) => e.station + '|' + Math.floor(e.at / 60000) + '|' + e.title));
            let added = 0;
            for (const e of Array.isArray(entries) ? entries.slice(0, 50) : []) {
                if (!e || !e.title || !e.station || !Number.isFinite(e.at)) continue;
                const k = e.station + '|' + Math.floor(e.at / 60000) + '|' + e.title;
                if (seen.has(k)) continue;
                seen.add(k);
                mine.push({ at: e.at, station: e.station, stationName: e.stationName || e.station, title: e.title, artist: e.artist || '', album: e.album || '', cover: e.cover || '' });
                added++;
            }
            mine.sort((x, y) => y.at - x.at);
            all['#radio:' + session.email] = mine.slice(0, 5000);
            await store.set(all);
            return { ok: true, added };
        },

        async counters() {
            const sources = session ? Object.keys((await bucket()).mine).length : 0;
            return { listens: await db.settings.get('kaona:mock:listens', 0), likes: await db.settings.get('kaona:mock:likes', 0), sources };
        },
        mockCounters() { return this.counters(); },
    };
}
