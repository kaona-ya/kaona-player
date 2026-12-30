// One account at a time on a device. The device remembers whose it is (OWNER_KEY); when another account signs
// in, or when its owner signs out, everything that person left here goes before anything is read or sent:
// servers and their tokens, playlists, hearts, listens, settings, downloads, caches. What stays is the device's
// own: its folders and their songs, its language, its volume, its outputs.
//
//   the start      startAccount() (main.js, right after the database and the session, before any sync)
//   no session     the owner noted has none: the start stops on account-lock.js, nothing of theirs is read, shown
//                  nor cleared until they sign in again, or somebody chooses to start fresh
//   a sign-in      createAccountGate() (kaona-client asks it before it keeps a new session): another account is
//                  asked about first, then the page starts again, so that nothing in memory outlives the change
//   a sign-out     leaveDevice() marks the device, then the page starts again
//
// Nothing goes unasked unless the owner was noted here. An app from before this file noted nobody: the account it
// last read is recognised (whose()), and when that says nothing the person signing in answers, « keep all » included.
//
// Settings and localStorage are cleared by default: a key is kept only when it is listed below.
//
// What a person made here and the account does not hold (OWN_SETTINGS, OWN_LOCAL: a radio typed by hand, a cover
// chosen…; the hearts and the play counts of the folders' songs) is set aside under that person's id, shown to
// nobody else, and put back when they sign in again.

import { PLAIN_KEY, LEFT_KEY } from '../../player/server-secrets.js';

export const OWNER_KEY = 'account:owner';
/** The owner's e-mail: the same person under another id (an account deleted, then made again). */
export const OWNER_EMAIL_KEY = 'account:ownerEmail';
export const LEAVING_KEY = 'account:leaving';
export const ASIDE_PREFIX = 'account:aside:';
/** localStorage: its change tells the app's other windows that the account did. */
export const CHANGED_KEY = 'kaona:account-changed';
const SOURCES_KEY = 'sources:state'; // library.js: { seen: { email } }
const HISTORY_KEY = 'account:history'; // account-history.js: { who }
// The owner nobody noted (an app from before these marks, signed out): someone, and not the one signing in.
const UNKNOWN = '?';
/** Downloaded files still to delete: { paths, tries }. Written with the clearing, tried again at the next starts. */
export const LEFT_FILES_KEY = 'offline:leftFiles';
const LEFT_FILES_TRIES = 6;

const KEPT_SETTINGS = new Set(['kaona:session', 'kaona:features', 'kaona:deviceId', OWNER_KEY, PLAIN_KEY, LEFT_KEY,
    'ui:lang', 'player:lang', 'theme:newInstall', 'offline:wifiOnly', 'offline:capGb', 'call:pause']);
const KEPT_SETTING_PREFIXES = ['desktop:', 'updates:', 'local:', ASIDE_PREFIX];
export const keepsSetting = (key) => KEPT_SETTINGS.has(key) || KEPT_SETTING_PREFIXES.some((p) => String(key).startsWith(p));

/** localStorage: what belongs to the device. */
export const KEPT_LOCAL = new Set(['kaona:db:v1', CHANGED_KEY,
    // language, icon, window and screen
    'kaona:locale', 'kaona:shell-lang', 'kaona:android-locale', 'kaona:ios-app-lang', 'kaona:mac:lang', 'kaona:app-icon',
    'kaona:deskLayout', 'kaona:lookRail', 'kaona:side-width', 'kaona:rowCols', 'kaona:friendsPanelWidth',
    'kaona:playlistsPanel', 'kaona:playlistsPanel:chosen', 'kaona:mini-mode', 'kaona:mini-square-size',
    'kaona:tvViewportWidth', 'kaona:tvViewportV2', 'kaona:tvViewportV3', 'kaona:tvViewportChosen', 'kaona:remotePointer',
    // sound
    'kaona:volume', 'kaona:audio-output', 'kaona:bit-perfect', 'kaona:bit-perfect-device', 'kaona:native-audio', 'kaona:gapless', 'kaona:sons',
    // the network's allowance, the updates
    'kaona:data-cap-mb', 'kaona:data-reset-day', 'kaona:data-pinched', 'kaona:data-warned', 'kaona:soundcloud-usage', 'kaona:discover-spend',
    'kaona:updateWaiting', 'kaona:updateInstall', 'kaona:connect-simulator']);
// Kaolu Player's shell and Kaona Video keep their own (the queue, kaona:player:v1, is Music's).
const OTHERS = ['kaona:player:', 'kaona:video', 'kaona:prepare60:'];
const QUEUE_KEY = 'kaona:player:v1';
export const keepsLocal = (key) => !String(key).startsWith('kaona:') || KEPT_LOCAL.has(key)
    || (key !== QUEUE_KEY && OTHERS.some((p) => key.startsWith(p)));

export const OWN_SETTINGS = ['radios:custom', 'radios:edits', 'radios:order', 'albums:covers', 'playlist:artLocal', 'library:madeAt'];
export const OWN_LOCAL = ['kaona:userShortcuts', 'kaona:lyrics:custom'];

/** Who an account is, on this device ('' signed out). */
export const accountId = (user) => String((user && (user.id || user.email)) || '');

const emailOf = (v) => String(v || '').trim().toLowerCase();

// (a session from an old kaona-api had no id: the device was then its e-mail's)
const isOwner = (owner, user) => !!user && ((!!user.id && String(user.id) === owner.id)
    || (!!emailOf(user.email) && [owner.email, emailOf(owner.id)].includes(emailOf(user.email))));

const localKeys = (storage) => {
    const out = [];
    for (let i = 0; i < storage.length; i++) out.push(storage.key(i));
    return out;
};

/**
 * Whose this device is: { id, email, noted }, empty when nobody's. Not `noted` (an app from before this file): the
 * account whose sources it last read, else the one whose listens it read.
 */
async function whose(db) {
    const id = String(await db.settings.get(OWNER_KEY, '') || '');
    if (id) return { id, email: emailOf(await db.settings.get(OWNER_EMAIL_KEY, '')), noted: true };
    const sources = await db.settings.get(SOURCES_KEY, null);
    const email = emailOf(sources && sources.seen && sources.seen.email);
    if (email) return { id: '', email, noted: false };
    const past = await db.settings.get(HISTORY_KEY, null);
    return { id: String((past && past.who) || ''), email: '', noted: false };
}

export async function deviceOwner(db) {
    const owner = await whose(db);
    return owner.id || owner.email;
}

async function noteOwner(db, user) {
    const id = accountId(user);
    const email = emailOf(user.email);
    const same = String(await db.settings.get(OWNER_KEY, '') || '') === id;
    // The e-mail first: without an id beside it, it says nothing.
    if ((email || !same) && await db.settings.get(OWNER_EMAIL_KEY, '') !== email) await db.settings.set(OWNER_EMAIL_KEY, email);
    if (!same) await db.settings.set(OWNER_KEY, id);
}

/** No owner noted, yet something here only an account could leave: a service linked to it, what it knows. */
async function leftByAnAccount(db) {
    if (await db.settings.get('known:account', null)) return true;
    return (await db.servers.list()).some((s) => s.kind === 'spotify' || s.kind === 'soundcloud');
}

/** What this person made here and the account does not hold, or null. */
async function ownThings(db, storage) {
    const settings = {};
    const local = {};
    for (const k of OWN_SETTINGS) { const v = await db.settings.get(k, null); if (v != null) settings[k] = v; }
    if (storage) for (const k of OWN_LOCAL) { const v = storage.getItem(k); if (v != null) local[k] = v; }
    // A server's songs have their hearts on that server, and other ids once it is added again.
    const hearts = (await db.likes.list()).filter((l) => !String(l.trackId).startsWith('sub:')).map((l) => [l.trackId, l.createdAt || 0]);
    const plays = (await db.tracks.all()).filter((x) => x.playCount > 0).map((x) => [x.id, x.playCount, x.lastPlayedAt || 0]);
    return Object.keys(settings).length || Object.keys(local).length || hearts.length || plays.length ? { settings, local, hearts, plays } : null;
}

const listOf = (v) => (Array.isArray(v) ? v : []);

/** Set aside twice (a clearing stopped halfway, begun again): what the first pass kept stays. */
function together(kept, own) {
    if (!kept) return own;
    const plays = new Map(listOf(kept.plays).map((p) => [p[0], p]));
    for (const p of own.plays) if (!plays.has(p[0]) || plays.get(p[0])[1] < p[1]) plays.set(p[0], p);
    return {
        settings: { ...kept.settings, ...own.settings },
        local: { ...kept.local, ...own.local },
        hearts: [...new Map([...own.hearts, ...listOf(kept.hearts)])],
        plays: [...plays.values()],
    };
}

/**
 * Everything of the person `who` off this device, for `user` (null: nobody). `aside`: keep for their return what only
 * this device has. What may refuse comes first (`clearElsewhere`), the database last: it holds the marks this is
 * decided on, so a start stopped halfway does it all again. The downloaded files go after their rows (removeLeftFiles):
 * a clearing that fails leaves no row without its file.
 */
async function clearPerson({ db, storage, removeFiles, clearElsewhere, who, user, aside }) {
    if (who && aside) {
        const own = await ownThings(db, storage);
        if (own) await db.settings.set(ASIDE_PREFIX + who, together(await db.settings.get(ASIDE_PREFIX + who, null), own));
    }
    if (clearElsewhere) await clearElsewhere();
    const files = new Set(listOf((await db.settings.get(LEFT_FILES_KEY, null) || {}).paths));
    for (const r of await db.offline.list().catch(() => [])) for (const p of [r.path, r.coverPath]) if (p) files.add(p);
    if (storage) for (const k of localKeys(storage)) if (!keepsLocal(k)) storage.removeItem(k);
    const put = [[OWNER_KEY, accountId(user)], [OWNER_EMAIL_KEY, emailOf(user && user.email)]];
    if (files.size && removeFiles) put.push([LEFT_FILES_KEY, { paths: [...files], tries: 0 }]);
    await db.clearPerson({ keepsSetting, put });
}

/**
 * The files of the downloads cleared, deleted. The host says how many went, never which: short of all, the list is
 * tried again at the next starts, a few times (one already gone is never counted). A host that says nothing is
 * believed. A path downloaded again since is somebody's.
 */
async function removeLeftFiles({ db, removeFiles }) {
    const left = await db.settings.get(LEFT_FILES_KEY, null);
    if (!left || !removeFiles) return;
    try {
        const used = new Set((await db.offline.list()).flatMap((r) => [r.path, r.coverPath]));
        const paths = listOf(left.paths).filter((p) => !used.has(p));
        const tries = (Number(left.tries) || 0) + 1;
        let gone = 0;
        try { const n = paths.length ? await removeFiles(paths) : 0; gone = typeof n === 'number' ? n : paths.length; } catch (e) { console.warn('[compte] fichiers :', (e && e.message) || e); }
        await db.settings.set(LEFT_FILES_KEY, gone >= paths.length || tries >= LEFT_FILES_TRIES ? null : { paths, tries });
    } catch (e) { console.warn('[compte] fichiers :', (e && e.message) || e); }
}

/** Puts back what `who` had set aside here; true when there was something. Hearts or play counts the database refuses stay aside. */
async function bringBack({ db, storage, who }) {
    const own = await db.settings.get(ASIDE_PREFIX + who, null);
    if (!own) return false;
    for (const [k, v] of Object.entries(own.settings || {})) if (OWN_SETTINGS.includes(k)) await db.settings.set(k, v);
    if (storage) for (const [k, v] of Object.entries(own.local || {})) if (OWN_LOCAL.includes(k)) storage.setItem(k, v);
    const left = { settings: {}, local: {}, hearts: listOf(own.hearts), plays: listOf(own.plays) };
    try {
        const here = new Set((await db.likes.list()).map((l) => l.trackId));
        for (const [id, at] of left.hearts) if (!here.has(id)) await db.likes.set(id, true, at || undefined);
        left.hearts = [];
        if (left.plays.length) await db.tracks.restorePlays(left.plays);
        left.plays = [];
    } catch (e) { console.warn('[compte] titres likés et écoutes :', (e && e.message) || e); }
    await db.settings.set(ASIDE_PREFIX + who, left.hearts.length || left.plays.length ? left : null);
    return true;
}

/**
 * Kaolu Player's shell around this page (player/shell.js), once it is up: { settled(), clear() }. Null on the web.
 * This page may start before the shell's own script has run. It rejects when that shell never comes: what the last
 * person left in Kaona Video would stay.
 */
export async function shellAccount({ win = typeof window !== 'undefined' ? window : null, timeoutMs = 20000, everyMs = 50 } = {}) {
    let shell = null;
    try { if (win && win.parent !== win && win.parent.document.documentElement.hasAttribute('data-kaona-player')) shell = win.parent; } catch { /* a page of another site around this one */ }
    if (!shell) return null;
    for (let t = 0; ; t += everyMs) {
        if (shell.kaonaPlayer && shell.kaonaPlayer.account) return shell.kaonaPlayer.account;
        if (t >= timeoutMs) throw new Error('Kaolu Player ne répond pas');
        await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
}

/**
 * At the start: the device made the one of the account signed in. `user`: that account, null signed out. Over an owner
 * who was only guessed, that account takes the device as it is: a question alone clears then (createAccountGate).
 * `clearElsewhere()`: what that person left outside this page (Kaona Video, the phone's own lists); it may reject.
 * { cleared }: the page must start again (what its modules read while loading is the last person's).
 * { failed, other }: the clearing did not go through, and is due at the next start; with `other`, the caller must not
 * go on with that session.
 */
export async function settleAccount({ db, user = null, storage = null, removeFiles = null, clearElsewhere = null } = {}) {
    const id = accountId(user);
    const owner = await whose(db);
    const leaving = await db.settings.get(LEAVING_KEY, null);
    const other = !!id && owner.noted && !isOwner(owner, user);
    if (leaving || other) {
        try {
            await clearPerson({ db, storage, removeFiles, clearElsewhere, who: owner.noted && owner.id !== UNKNOWN ? owner.id : '', user, aside: !(leaving && leaving.forget) });
        } catch (e) {
            console.error('[compte] effacement impossible :', (e && e.message) || e);
            if (!leaving) await leaveDevice(db).catch(() => {});
            return { cleared: false, failed: true, other };
        }
        await removeLeftFiles({ db, removeFiles });
        if (id) await bringBack({ db, storage, who: id });
        return { cleared: true };
    }
    await removeLeftFiles({ db, removeFiles });
    if (id) {
        await noteOwner(db, user);
        await bringBack({ db, storage, who: id });
    }
    return { cleared: false };
}

/** A sign-out begun here and stopped halfway (the app closed meanwhile): its owner's session is still open. */
async function leavingHalfway(db, user) {
    if (!user || !await db.settings.get(LEAVING_KEY, null)) return false;
    const owner = await whose(db);
    return owner.noted && isOwner(owner, user); // another account accepted in their place keeps its session
}

/** { email } (masked, '' when not known) while the device waits for the owner it noted; null when it may open. */
export async function accountLock(db, user) {
    if (accountId(user)) return null;
    const owner = await whose(db);
    return owner.noted ? { email: maskEmail(knownEmail(owner)) } : null;
}

/**
 * The account's part of a start: a sign-out stopped halfway is finished, the device settled (settleAccount, whose
 * answer this is), then `lock` (accountLock): not null, the caller opens nothing but account-lock.js. A session that
 * ended clears nothing by itself. The demo client has no session that ends: never locked. `waits` false (a phone, a
 * TV): that screen is a computer's and the web's, the app opens signed out.
 */
export async function startAccount({ db, kaona, waits = true, ...rest }) {
    if (await leavingHalfway(db, kaona.me())) await kaona.signOut();
    const settled = await settleAccount({ db, user: kaona.me(), ...rest });
    if (settled.cleared) return { ...settled, lock: null };
    // Not cleared: that session is not opened over the last account's things.
    if (settled.failed && settled.other) await kaona.signOut();
    return { ...settled, lock: !waits || kaona.kind === 'mock' ? null : await accountLock(db, kaona.me()) };
}

/** a•••@example.com: enough for its owner to know it, and not said whole to someone else. */
const knownEmail = (owner) => owner.email || (owner.id.includes('@') ? emailOf(owner.id) : '');
const maskEmail = (email) => { const at = email.lastIndexOf('@'); return at > 0 ? `${[...email][0]}•••${email.slice(at)}` : ''; };

/**
 * Asked by kaona-client before a new session is kept. `ask({ sure, known, another, email })` → true: what is here goes; false: that sign-in
 * is given up; 'keep': all of it is that account's (not taken when `sure`: the owner was noted, and is another; nor
 * when `another`: not noted, but the e-mail known here is not the one signing in).
 * `known`: not noted, but what is here names an account, and it is another one; `email`: its address, masked.
 * 'keep': the device's own account, or its first; 'restart': another one, accepted; 'refuse': another one, refused.
 * `onBack()`: what the account had set aside here is in the database again.
 */
export function createAccountGate({ db, ask, storage = null, onBack = null }) {
    return async (user) => {
        const id = accountId(user);
        const owner = await whose(db);
        if (!isOwner(owner, user) && (owner.id || owner.email || await leftByAnAccount(db))) {
            const sure = owner.noted && owner.id !== UNKNOWN;
            const email = sure ? '' : knownEmail(owner);
            const another = !!email && !!emailOf(user && user.email);
            const answer = await ask({ sure, known: !sure && !!(owner.id || owner.email), another, email: maskEmail(email) });
            if (sure || another || answer !== 'keep') {
                if (answer !== true) return 'refuse';
                if (!sure) await db.settings.set(OWNER_KEY, UNKNOWN); // settleAccount clears a noted owner's only
                return 'restart';
            }
        }
        if (id) {
            await noteOwner(db, user);
            await db.settings.set(LEAVING_KEY, null); // a sign-out that did not go through: its account is back
            if (await bringBack({ db, storage, who: id }) && onBack) await onBack();
        }
        return 'keep';
    };
}

/**
 * The question of createAccountGate on the screen. `confirm`: dialog.js askConfirm; `note()`: what goes, an element;
 * `send()`: what the account signed in here does not have yet, false when some of it could not go.
 * When another account is known, « start fresh » is the button put forward, not « keep everything »; and the only one
 * when its e-mail is not the one signing in (`another`).
 */
export function createAccountQuestion({ confirm, t, note = () => null, send = async () => true }) {
    return async ({ sure = false, known = false, another = false, email = '' } = {}) => {
        if (another) {
            if (!await confirm(t('accountSwitch.unsureOf', { email }), { ok: t('accountSwitch.fresh'), careful: true })) return false;
        } else if (!sure) {
            const keep = t('accountSwitch.mine'), fresh = t('accountSwitch.fresh');
            const r = await confirm(t('accountSwitch.unsure'),
                { ok: known ? fresh : keep, other: known ? keep : fresh, careful: true });
            if (!r) return false;
            if ((r === 'other') === known) return 'keep';
        }
        const yes = sure ? { ok: t('accountSwitch.otherOk') } : { ok: t('accountSwitch.fresh'), danger: true };
        if (!await confirm(sure ? t('accountSwitch.other') : t('accountSwitch.freshAsk'), { ...yes, careful: true, body: note() })) return false;
        return !!(await send() || await confirm(t('accountSwitch.unsent'), { ...yes, danger: true, careful: true }));
    };
}

/** The device's owner leaves: cleared at the next start. `forget`: the account itself is gone, nothing is set aside. */
export async function leaveDevice(db, { forget = false } = {}) {
    await db.settings.set(LEAVING_KEY, { forget });
}

/** Nothing more is written by this page, the app's other windows start again, then this one. */
export function restartPage({ db, storage = null, go = () => location.reload() } = {}) {
    if (db && typeof db.freeze === 'function') db.freeze();
    try { if (storage) storage.setItem(CHANGED_KEY, String(Date.now())); } catch { /* private mode */ }
    try { // the room of a Jam is this page's (jam.js)
        if (typeof sessionStorage !== 'undefined') for (const k of localKeys(sessionStorage)) if (k.startsWith('kaona:')) sessionStorage.removeItem(k);
    } catch { /* private mode */ }
    go();
}

/** The app's other windows and frames (the same localStorage): `cb` when the account changed in one of them. */
export function onAccountChanged(cb, { target = typeof window !== 'undefined' ? window : null, storage = null } = {}) {
    if (!target) return;
    const mark = () => { try { return storage ? storage.getItem(CHANGED_KEY) : null; } catch { return null; } };
    const opened = mark();
    target.addEventListener('storage', (e) => { if (e.key === CHANGED_KEY && e.newValue) cb(); });
    // A page the browser kept aside and shows again (« back ») heard nothing meanwhile.
    target.addEventListener('pageshow', (e) => { if (e.persisted && mark() !== opened) cb(); });
}

/**
 * What Réglages needs to sign out: { flush(), leave({ forget }) }, given by main.js.
 * flush() sends what the account does not have yet; false when some of it could not go.
 */
let leaving = null;
export const setLeaving = (v) => { leaving = v; };
export const accountLeaving = () => leaving;

/** `jobs`: functions that each send something; `left()`: what is still here to send. */
export async function flushAccount({ jobs, left = async () => 0, timeoutMs = 15000 }) {
    let timer = 0;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
    const all = Promise.all(jobs.map((f) => f())).then(async () => !(await left()));
    try { return await Promise.race([all, late]); } catch (e) { console.warn('[compte]', (e && e.message) || e); return false; } finally { clearTimeout(timer); }
}
