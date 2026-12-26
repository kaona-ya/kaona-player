// The servers' tokens in the system's keychain (src-tauri/src/secret_store.rs), for the two databases: Kaona Music's
// and Kaona Video's table `servers`. Used by both pages' hosts and by the shell, which carries servers from one to the
// other: whoever reads or writes `token` and `salt` goes through here.
//
//   the entry     one per server and slot. It holds the token, and Subsonic's salt with it (they only work together).
//                 A Jellyfin or Emby row keeps its user's id in `salt`: that is no secret and stays in the row.
//   the row       its `token` says « keychain:<slot> » in place of the token. '' still means « signed out ».
//   the slots     'm' is written by the migration only, 'a' and 'b' by a sign-in, always in the one the row does not
//                 name. The row alone says which entry counts: stopped anywhere, it names a token that works, and a
//                 migration that ends late never writes over a sign-in made meanwhile in another frame.
//
//   migration     for each token still in a row: copied into the keychain, read back, and only then taken out of the
//                 row, if the row still holds that very token. A row the keychain refuses stays as it is and the next
//                 one is taken; a keychain that answers nothing any more stops it. The next start tries again.
//   a sign-in     the keychain refusing: the token in the row, as before there was one.
//   a silence     a row that names an entry the keychain does not answer for: an error for the shell (its run stops,
//                 nothing written), signed out for this run on a page (`secretUnread`). Row and entry stay.
//   the way back  the setting PLAIN_KEY true in that database: at the next start its tokens go back into the rows
//                 and stay there (an older version reads them again).
//   two frames    the shell and a page write the same rows: one at a time, under a lock of the origin
//                 (navigator.locks). Where there is none, no entry of a row that is still there is ever deleted: another
//                 frame may be about to name it. It goes with the row.
//   a clearing    the ids are noted (LEFT_KEY) before the rows go, so that an entry the keychain would not delete is
//                 tried again at the next starts.

export const SLOTS = ['m', 'a', 'b'];
export const PLAIN_KEY = 'servers:tokensInDb';
export const LEFT_KEY = 'servers:leftSecrets';
const MARK = 'keychain:';

/** The slot a row's `token` names, '' when it holds a token (or nothing). */
export const slotOf = (token) => {
    const s = String(token || '');
    return s.startsWith(MARK) && SLOTS.includes(s.slice(MARK.length)) ? s.slice(MARK.length) : '';
};
const saltIsSecret = (kind) => (kind || 'subsonic') === 'subsonic';

// The page the old value was on is wiped with it (secure_delete), in the same call: the plugin's pool gives no
// connection of one's own from a call to the next.
// (secret_store.rs runs this text through sqlx in its tests.)
export const wiped = (sql) => 'pragma secure_delete = on;\n' + sql;

/** What an entry holds. The error says nothing of it. */
function unpack(text) {
    let v = null;
    try { v = JSON.parse(text); } catch { /* said below */ }
    if (!v || typeof v.token !== 'string') throw new Error('entrée illisible');
    return v;
}

/**
 * `select` / `execute`: one database. `salted`: its table has a `salt` (Music's). `secret`: { available() → boolean or a promise,
 * get(id, slot) → text or null, set(id, slot, text), del(id, slot) }. `locks`: the origin's, null when there is none.
 */
export function createServerSecrets({ select, execute, salted = false, secret, warn = () => {}, locks = globalThis.navigator?.locks }) {
    const columns = salted ? 'id, kind, token, salt' : 'id, kind, token';
    const said = new Set();
    const say = (what, e) => { if (!said.has(what)) { said.add(what); warn(`[kaona] trousseau : ${what} (${String((e && e.message) || e)})`); } };

    // This page's writes one after the other, and one frame at a time.
    let tail = Promise.resolve();
    let alone = false;
    const held = async (work) => {
        let began = false;
        try {
            if (locks) return await locks.request('kaona:servers:' + (salted ? 'music' : 'video'), () => { began = alone = true; return work(); });
        } catch (e) { if (began) throw e; } finally { alone = false; }
        return work();
    };
    const inTurn = (work) => { const p = tail.then(() => held(work)); tail = p.catch(() => {}); return p; };

    const setting = async (key) => {
        const [r] = await select('select value from settings where key = $1', [key]);
        try { return r ? JSON.parse(r.value) : null; } catch { return null; }
    };
    const putSetting = (key, value) => (value === null
        ? execute('delete from settings where key = $1', [key])
        : execute('insert into settings (key, value) values ($1, $2) on conflict(key) do update set value = excluded.value', [key, JSON.stringify(value)]));

    const rowOf = async (id) => (await select(`select ${columns} from servers where id = $1`, [id]))[0] || null;
    const there = async () => { try { return !!secret && (await secret.available()) === true; } catch { return false; } };
    const usable = async () => (await there()) && (await setting(PLAIN_KEY)) !== true;

    const pack = ({ kind, token, salt }) => JSON.stringify(salted && saltIsSecret(kind) ? { token, salt: salt || '' } : { token });
    async function keep(id, slot, text) {
        await secret.set(id, slot, text);
        if ((await secret.get(id, slot)) !== text) throw new Error('relu différent');
    }

    // The entries of `id` its row does not name (see « two frames »). It rejects when the keychain would not.
    async function tidy(id) {
        const row = await rowOf(id);
        if (row && !alone) return;
        for (const s of SLOTS) if (s !== slotOf(row && row.token)) await secret.del(id, s);
    }
    const note = async (ids) => putSetting(LEFT_KEY, [...new Set([...((await setting(LEFT_KEY)) || []), ...ids])]);
    // The same, never in the way of what was asked: what stays is noted for the next start.
    const tidied = async (id) => {
        try { if (await there()) await tidy(id); } catch (e) {
            say('effacement impossible', e);
            await note([id]).catch(() => {});
        }
    };

    /** The rows with their tokens. `strict`: a silent keychain is an error. An entry that is gone: signed out. */
    async function open(rows, { strict = false } = {}) {
        const out = [];
        for (const row of rows) {
            let r = row;
            let found = null;
            try {
                for (let slot = slotOf(r.token), again = true; slot; slot = slotOf(r.token)) {
                    if (!(await there())) throw new Error('trousseau indisponible');
                    const text = await secret.get(r.id, slot);
                    if (text) { found = unpack(text); break; }
                    // Nothing there: the row may have changed since it was read (a sign-in in another frame).
                    const now = again ? await rowOf(r.id) : null;
                    again = false;
                    if (!now || now.token === r.token) { found = { token: '', salt: '' }; break; }
                    r = { ...r, token: now.token, ...(salted ? { salt: now.salt } : {}) };
                }
            } catch (e) {
                if (strict) throw e;
                say('un serveur reste sans session pour ce lancement', e);
                found = { token: '', salt: '' };
                r = { ...r, secretUnread: true };
            }
            if (found) r = { ...r, token: String(found.token || ''), ...(salted && saltIsSecret(r.kind) ? { salt: String(found.salt || '') } : {}) };
            out.push(r);
        }
        return out;
    }

    /**
     * A row written with its token: `commit({ token, salt })` puts in the database what goes in the row.
     * `salt` undefined: the one it has. `secretUnread`: a row as `open` gave it while the keychain was silent, written
     * back for something else: its '' is no sign-out, what the row says stays.
     */
    const save = ({ id, kind, token, salt, secretUnread = false }, commit) => inTurn(async () => {
        const was = await rowOf(id);
        if (secretUnread && !token && slotOf(was && was.token)) return void await commit({ token: was.token, salt: was.salt });
        const at = { kind: kind || (was && was.kind), token: String(token || ''), salt };
        if (salted && salt === undefined && was && saltIsSecret(at.kind)) at.salt = (await open([was]))[0].salt;
        let slot = '';
        if (at.token && await usable()) {
            const free = slotOf(was && was.token) === 'a' ? 'b' : 'a';
            try { await keep(id, free, pack(at)); slot = free; } catch (e) {
                say('écriture impossible, le jeton reste dans la base', e);
            }
        }
        try {
            await commit(slot ? { token: MARK + slot, salt: saltIsSecret(at.kind) ? '' : at.salt } : { token: at.token, salt: at.salt });
        } finally { await tidied(id); }
    });

    // The entries noted before. Those the keychain keeps stay noted.
    async function sweep() {
        const ids = await setting(LEFT_KEY);
        if (!Array.isArray(ids) || !(await there())) return;
        const left = [];
        for (const id of ids) try { await tidy(id); } catch { left.push(id); }
        await putSetting(LEFT_KEY, left.length ? left : null);
    }

    /** Rows deleted by `commit`: those of `ids`, or every one. The setting LEFT_KEY must outlive it. */
    const forget = (ids, commit) => inTurn(async () => {
        // A row that names no entry may have one all the same, left by a sign-in that was stopped.
        const any = await there();
        const gone = (await select('select id, token from servers')).filter((r) => (any || slotOf(r.token)) && (!ids || ids.includes(r.id))).map((r) => r.id);
        if (gone.length) await note(gone);
        await commit();
        if (gone.length) await sweep().catch((e) => say('effacement impossible', e));
    });

    // `work` for each row. One that fails is left as it is; the others follow as long as the keychain answers at all.
    async function each(rows, what, work) {
        let moved = 0;
        for (const row of rows) {
            try { if (await work(row)) moved += 1; } catch (e) {
                say(what, e);
                try { await secret.get('probe', SLOTS[0]); } catch { break; }
            }
        }
        return moved;
    }

    const giveBack = async () => each((await select(`select ${columns} from servers`)).filter((r) => slotOf(r.token)), 'un jeton n’a pas pu revenir dans la base', async (row) => {
        const [r] = await open([row], { strict: true });
        if (!r.token) return false;
        await execute(`update servers set token = $1${salted ? ', salt = $4' : ''} where id = $2 and token = $3`, [r.token, row.id, row.token, ...(salted ? [r.salt] : [])]);
        await tidied(row.id);
        return ((await rowOf(row.id)) || {}).token === r.token;
    });

    const takeOut = async () => {
        const rows = (await select(`select ${columns} from servers where token <> ''`)).filter((r) => !slotOf(r.token));
        if (!rows.length || !(await there())) return 0;
        return each(rows, 'un jeton reste dans la base', async (row) => {
            try {
                await keep(row.id, 'm', pack(row));
                const wipeSalt = salted && saltIsSecret(row.kind);
                await execute(wiped(`update servers set token = $1${wipeSalt ? ", salt = ''" : ''} where id = $2 and token = $3`), [MARK + 'm', row.id, row.token]);
            } catch (e) { await tidied(row.id); throw e; }
            // The row changed meanwhile: what it says now counts, this copy does not.
            if (slotOf(((await rowOf(row.id)) || {}).token) === 'm') return true;
            await tidied(row.id);
            return false;
        });
    };

    /** At each start: how many tokens left the rows (or came back, PLAIN_KEY). It never rejects. */
    const migrate = async () => {
        let back = false;
        const moved = await inTurn(async () => {
            await sweep();
            back = (await setting(PLAIN_KEY)) === true;
            return back ? giveBack() : takeOut();
        }).catch((e) => { say('migration arrêtée, les jetons restants sont dans la base', e); return 0; });
        if (moved && !back) await compact(execute);
        return moved;
    };

    return { open, save, forget, migrate };
}

/** What the file still holds of values replaced before: gone once it is written again. Not vital: refused, it stays. */
async function compact(execute) {
    try { await execute('vacuum'); } catch { /* the database was busy */ }
}

// The names Jellyfin and Emby read their key under. Another address keeps all it has.
const KEY_PARAMS = new Set(['apikey', 'api_key', 'x-emby-token', 'x-mediabrowser-token']);
/** An address without the server's key: it is remembered, never opened again as it is. */
export function withoutKey(url) {
    const s = String(url || '');
    const q = s.indexOf('?');
    if (q < 0 || !/^https?:/i.test(s)) return s;
    const hash = s.indexOf('#', q);
    const end = hash < 0 ? s.length : hash;
    const kept = s.slice(q + 1, end).split('&').filter((p) => !KEY_PARAMS.has(p.split('=')[0].toLowerCase()));
    return s.slice(0, q) + (kept.length ? '?' + kept.join('&') : '') + s.slice(end);
}

/** Kaona Video's « Reprendre » rows written with a key in an address. It never rejects. */
export async function cleanHistory({ select, execute, warn = () => {} }) {
    const cols = ['stream_url', 'poster_url', 'backdrop_url'];
    let n = 0;
    try {
        for (const r of await select(`select item_id, ${cols.join(', ')} from watch_history where ${cols.map((c) => `${c} like '%key=%' or ${c} like '%token=%'`).join(' or ')}`)) {
            const clean = cols.map((c) => withoutKey(r[c]));
            if (cols.every((c, i) => clean[i] === String(r[c] || ''))) continue;
            await execute(wiped(`update watch_history set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where item_id = $1 and stream_url = $5`), [r.item_id, ...clean, r.stream_url]);
            n += 1;
        }
    } catch (e) { warn('[kaona] historique : ' + String((e && e.message) || e)); }
    if (n) await compact(execute);
    return n;
}

/**
 * The iPhone's page may be started, or read its keychain, while the phone is locked: a keychain that answers nothing
 * then leaves it signed out. This gives back `call`, and remembers the reads that failed. Once the page is on the
 * screen again and each of them answers, `again()` starts it over; not while `busy()` (something plays): at the next
 * return then.
 */
export function readAgainOnScreen(call, { again, busy = () => false, doc = globalThis.document }) {
    const failed = new Map();
    let asking = false;
    const back = async () => {
        if (!failed.size || asking || doc.visibilityState !== 'visible' || busy()) return;
        asking = true;
        try {
            for (const [cmd, args] of [...failed.values()]) await call(cmd, args);
            if (busy()) return;
            failed.clear();
            again();
        } catch { /* it still answers nothing: at the next return */ } finally { asking = false; }
    };
    doc.addEventListener('visibilitychange', back);
    return async (cmd, args) => {
        try { return await call(cmd, args); } catch (e) {
            if (/secret_get$/.test(cmd)) failed.set(cmd + JSON.stringify(args || {}), [cmd, args]);
            throw e;
        }
    };
}

/** The keychain as the hosts reach it: `call(command, args)` is their invoke. `side`: 'music' or 'video'. */
export function serverSecretOf({ call, side = '', available, prefix = '' }) {
    const cmd = (what) => prefix + (side ? '' : 'video_') + 'server_secret_' + what;
    const args = (id, slot) => ({ ...(side ? { side } : {}), id: String(id), slot });
    return {
        available,
        get: (id, slot) => call(cmd('get'), args(id, slot)),
        set: (id, slot, value) => call(cmd('set'), { ...args(id, slot), value }),
        del: (id, slot) => call(cmd('delete'), args(id, slot)),
    };
}

/** Kaona Music's data API (src/db/sql-db.js) with its servers' tokens in the keychain. */
export function withServerSecrets(db, { select, execute, secret, warn, locks }) {
    const secrets = createServerSecrets({ select, execute, salted: true, secret, warn, locks });
    const plain = db.servers;
    const clearPerson = db.clearPerson.bind(db);
    db.servers = {
        ...plain,
        list: async () => secrets.open(await plain.list()),
        add: (s) => secrets.save({ id: s.id, kind: s.kind, token: s.token, salt: s.salt ?? '' }, (cols) => plain.add({ ...s, ...cols })),
        update: (id, fields = {}) => (fields.token == null
            ? plain.update(id, fields)
            : secrets.save({ id, token: fields.token, salt: fields.salt ?? undefined }, (cols) => plain.update(id, { ...fields, ...cols }))),
        remove: (id) => secrets.forget([id], () => plain.remove(id)),
    };
    db.clearPerson = (o) => secrets.forget(null, () => clearPerson(o));
    secrets.migrate();
    return db;
}

const ROW_COLUMNS = {
    music: ['id', 'kind', 'name', 'url', 'username', 'token', 'salt', 'added_at'],
    video: ['id', 'name', 'kind', 'url', 'fallback_url', 'username', 'token', 'user_id', 'added_at'],
};
// What a run of the shell may change in a Video row: the names of the update below come from this list only.
const CHANGED_BY_SHELL = ['url', 'fallback_url', 'token'];

/** The table `servers` of one database as the shell reads and writes it (shell-lib.js runSharedSync), tokens included. */
export function createServerRows({ select, execute, side, secret, warn, locks }) {
    const secrets = createServerSecrets({ select, execute, salted: side === 'music', secret, warn, locks });
    const columns = ROW_COLUMNS[side];
    return {
        // A token the keychain does not give is an error here, never a server signed out.
        list: async () => secrets.open(await select(`SELECT ${columns.join(', ')} FROM servers`), { strict: true }),
        // Offered, not forced: a row of that id stays as it is, its token too.
        async insert(row) {
            if ((await select('SELECT id FROM servers WHERE id = $1', [row.id])).length) return;
            await secrets.save(row, (cols) => {
                const r = { ...row, ...cols };
                return execute(`INSERT INTO servers (${columns.join(', ')}) VALUES (${columns.map((c, i) => '$' + (i + 1)).join(', ')}) ON CONFLICT(id) DO NOTHING`, columns.map((c) => r[c]));
            });
        },
        async update(id, given) {
            const write = (fields) => {
                const cols = CHANGED_BY_SHELL.filter((c) => typeof fields[c] === 'string');
                if (!cols.length) return undefined;
                return execute(`UPDATE servers SET ${cols.map((c, i) => c + ' = $' + (i + 1)).join(', ')} WHERE id = $${cols.length + 1}`, [...cols.map((c) => fields[c]), id]);
            };
            if (typeof given.token !== 'string') return write(given);
            return secrets.save({ id, token: given.token }, ({ token }) => write({ ...given, token }));
        },
        // As Kaona Video removes a server itself (its host-tauri.js removeServer): its resume points go with it.
        async remove(id) {
            await secrets.forget([id], () => execute('DELETE FROM servers WHERE id = $1', [id]));
            await execute('DELETE FROM watch_history WHERE server_id = $1', [id]);
        },
        forget: secrets.forget,
        migrate: secrets.migrate,
    };
}
