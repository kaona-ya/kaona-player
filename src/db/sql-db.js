// The on-device data API over tauri-plugin-sql. Every method is async and
// returns plain objects; src/app/library.js never writes SQL itself.
//
// `conn` is { execute(sql, params), select(sql, params) } with $1, $2 … placeholders.

import { rewriteText } from '../app/local-ids.js';

const now = () => Date.now();

const TRACK_COLUMNS = [
    'id', 'file_uri', 'title', 'artist', 'album', 'album_artist', 'track_no', 'disc_no', 'year', 'genre',
    'duration_ms', 'artwork_uri', 'folder', 'file_size', 'modified_ms', 'added_at', 'lyrics', 'replay_gain',
    'codec', 'bit_rate', 'sample_rate', 'bit_depth', 'channels',
];

const num = (v) => (Number.isFinite(v) && v > 0 ? v : null);

function rowToTrack(r) {
    return {
        id: r.id,
        path: r.file_uri,
        title: r.title,
        artist: r.artist,
        album: r.album,
        albumArtist: r.album_artist,
        trackNo: r.track_no,
        discNo: r.disc_no,
        year: r.year,
        genre: r.genre,
        durationMs: r.duration_ms || 0,
        artworkPath: r.artwork_uri,
        folder: r.folder,
        fileSize: r.file_size,
        modifiedMs: r.modified_ms,
        addedAt: r.added_at,
        playCount: r.play_count || 0,
        lastPlayedAt: r.last_played_at,
        lyrics: r.lyrics || null,
        gainDb: Number.isFinite(r.replay_gain) ? r.replay_gain : null,
        // What the file holds (migration 6; null until the next scan).
        codec: r.codec || null,
        bitRate: num(r.bit_rate),
        sampleRate: num(r.sample_rate),
        bitDepth: num(r.bit_depth),
        channels: num(r.channels),
        source: 'local',
    };
}

function trackToValues(t) {
    return [
        t.id, t.path, t.title, t.artist, t.album ?? null, t.albumArtist ?? null, t.trackNo ?? null, t.discNo ?? null,
        t.year ?? null, t.genre ?? null, t.durationMs ?? 0, t.artworkPath ?? null, t.folder, t.fileSize ?? null,
        t.modifiedMs ?? null, t.addedAt ?? now(), t.lyrics ?? null, Number.isFinite(t.gainDb) ? t.gainDb : null,
        t.codec ?? null, num(t.bitRate), num(t.sampleRate), num(t.bitDepth), num(t.channels),
    ];
}

// A value written into a statement's text (transaction): SQLite's own quoting. A NUL would cut the text short.
const lit = (v) => (v == null ? 'null' : "'" + String(v).replace(/\0/g, '').replace(/'/g, "''") + "'");
// What rekeyLocal itself keeps in the settings: never rewritten.
const REKEY_OWN = /^local:(roots|ids:)/;

export function createSqlDb(conn) {
    const json = (v) => JSON.stringify(v);

    // Statements written whole or not at all. Sent as ONE list: the plugin's pool gives no connection of one's
    // own from a call to the next, so « begin » and « commit » must travel together. `params`: the values, $1,
    // $2 … shared by the whole list.
    async function transaction(sql, params = []) {
        try {
            await conn.execute('begin immediate;\n' + sql.join(';\n') + ';\ncommit;', params);
        } catch (e) {
            // The connection that failed sits somewhere in the pool with its transaction open:
            // each idle one is told to give up (those without a transaction refuse, unheard).
            for (let i = 0; i < 12; i++) { try { await conn.execute('rollback'); } catch { /* none open there */ } }
            throw e;
        }
    }
    // A playlist's rows replaced: $1 its id, $2 its items (itemsJson). One text for every playlist, whatever it
    // holds: sqlx keeps the statements it has prepared, by their text. « or rollback »: a row that is refused
    // closes the transaction on the very connection it was opened on. The playlist's id is read from its own
    // row, so that a playlist that is not there is refused this way too.
    const REPLACE_ITEMS = [
        'delete from local_playlist_items where playlist_id = $1',
        "insert or rollback into local_playlist_items (playlist_id, position, track_id, snapshot) select (select id from local_playlists where id = $1), key, json_extract(value, '$[0]'), json_extract(value, '$[1]') from json_each($2)",
    ];
    const itemsJson = (items) => json(items.map((it) => [it.trackId ?? null, it.snapshot ? json(it.snapshot) : null]));

    return {
        kind: 'sqlite',

        // Local ids and paths that changed (the iPhone, src/app/local-ids.js): the tracks' rows, the
        // folders, and everything that names a track (likes, play log, playlist items and their
        // snapshots, offline rows, settings whose key or value holds an id). One transaction.
        // `marker` ([key, value]) is written with it. Says how many statements ran.
        async rekeyLocal({ tracks = [], folders = [], ids = [], pairs = [], marker = null } = {}) {
            const map = new Map(ids);
            const sql = [];
            for (const t of tracks) sql.push(`update or replace local_tracks set id = ${lit(t.id)}, file_uri = ${lit(t.path)}, folder = ${lit(t.folder)}, artwork_uri = ${lit(t.artworkPath)} where id = ${lit(t.from)}`);
            for (const [from, to] of folders) sql.push(`update or replace local_folders set path = ${lit(to)} where path = ${lit(from)}`);
            if (map.size) {
                for (const table of ['likes', 'play_log', 'offline_tracks']) {
                    let rows = [];
                    try { rows = await conn.select(`select distinct track_id from ${table} where track_id like 'local:%'`); } catch { rows = []; }
                    for (const r of rows) {
                        const to = map.get(r.track_id);
                        if (to) sql.push(`update or replace ${table} set track_id = ${lit(to)} where track_id = ${lit(r.track_id)}`);
                    }
                }
            }
            if (map.size || pairs.length) {
                const items = await conn.select("select playlist_id, position, track_id, snapshot from local_playlist_items where track_id like 'local:%' or snapshot like '%local:%'");
                for (const it of items) {
                    const id = map.get(it.track_id) || it.track_id;
                    const snapshot = it.snapshot ? rewriteText(it.snapshot, map, pairs) : it.snapshot;
                    if (id === it.track_id && snapshot === it.snapshot) continue;
                    sql.push(`update local_playlist_items set track_id = ${lit(id)}, snapshot = ${lit(snapshot)} where playlist_id = ${lit(it.playlist_id)} and position = ${Number(it.position)}`);
                }
                const there = pairs.flatMap(([from]) => [` or instr(value, ${lit(from)}) > 0`, ` or instr(value, ${lit(encodeURIComponent(from))}) > 0`]).join('');
                const rows = await conn.select(`select key, value from settings where key like '%local:%' or value like '%local:%' or instr(value, 'local%3') > 0${there}`);
                for (const r of rows) {
                    if (REKEY_OWN.test(r.key)) continue;
                    const key = rewriteText(r.key, map);
                    const value = rewriteText(r.value, map, pairs);
                    if (key === r.key && value === r.value) continue;
                    if (key !== r.key) sql.push(`delete from settings where key = ${lit(r.key)}`);
                    sql.push(`insert or replace into settings (key, value) values (${lit(key)}, ${lit(value)})`);
                }
            }
            if (!sql.length) return 0;
            if (marker) sql.push(`insert or replace into settings (key, value) values (${lit(marker[0])}, ${lit(json(marker[1]))})`);
            await transaction(sql);
            return sql.length;
        },

        /// All a person left here (account-switch.js), in one transaction: what stays is the folders, their songs
        /// without their play counts, and the settings `keepsSetting` keeps. `put`: settings written with it.
        async clearPerson({ keepsSetting, put = [] }) {
            const keys = (await conn.select('select key from settings')).map((r) => r.key).filter((k) => !keepsSetting(k));
            const sql = ['delete from servers', 'delete from likes', 'delete from play_log', 'delete from local_playlist_items', 'delete from local_playlists',
                'update local_tracks set play_count = 0, last_played_at = null'];
            // (made by a migration: a database from before it has none)
            if ((await conn.select("select name from sqlite_master where type = 'table' and name = 'offline_tracks'")).length) sql.push('delete from offline_tracks');
            sql.push('delete from settings where key in (select value from json_each($1))');
            for (const [k, v] of put) sql.push(`insert or replace into settings (key, value) values (${lit(k)}, ${lit(json(v))})`);
            await transaction(sql, [JSON.stringify(keys)]);
        },

        tracks: {
            async all() {
                const rows = await conn.select('select * from local_tracks order by album_artist, album, disc_no, track_no, title');
                return rows.map(rowToTrack);
            },
            async byFolder(folder) {
                const rows = await conn.select('select * from local_tracks where folder = $1', [folder]);
                return rows.map(rowToTrack);
            },
            async count() {
                const rows = await conn.select('select count(*) as n from local_tracks');
                return rows[0] ? Number(rows[0].n) : 0;
            },
            // Batched upsert: 100 rows per statement keeps the IPC round trips low
            // on a 10,000-track library. Re-scanning a file keeps its id, play
            // count and last played date.
            async upsertMany(tracks) {
                const BATCH = 100;
                for (let i = 0; i < tracks.length; i += BATCH) {
                    const chunk = tracks.slice(i, i + BATCH);
                    const params = [];
                    const tuples = chunk.map((t, row) => {
                        const vals = trackToValues(t);
                        params.push(...vals);
                        const base = row * vals.length;
                        return '(' + vals.map((_, k) => '$' + (base + k + 1)).join(',') + ')';
                    });
                    const updates = TRACK_COLUMNS.filter((c) => c !== 'id' && c !== 'added_at')
                        .map((c) => `${c} = excluded.${c}`).join(', ');
                    await conn.execute(
                        `insert into local_tracks (${TRACK_COLUMNS.join(',')}) values ${tuples.join(',')} ` +
                        `on conflict(id) do update set ${updates}`,
                        params,
                    );
                }
            },
            async removeByFolder(folder) {
                await conn.execute('delete from local_tracks where folder = $1', [folder]);
            },
            async removeMissing(folder, keepIds) {
                // Called after a rescan: drop rows of files that are gone, in one statement.
                await conn.execute('delete from local_tracks where folder = $1 and id not in (select value from json_each($2))', [folder, JSON.stringify(keepIds)]);
            },
            async incrementPlay(id, at = now()) {
                await conn.execute('update local_tracks set play_count = play_count + 1, last_played_at = $2 where id = $1', [id, at]);
            },
            /// Play counts put back (account-switch.js): [[id, count, last played]], never lower than those here.
            async restorePlays(rows) {
                await conn.execute(
                    'update local_tracks set play_count = max(local_tracks.play_count, k.plays), last_played_at = nullif(max(coalesce(local_tracks.last_played_at, 0), k.at), 0) ' +
                    "from (select json_extract(value, '$[0]') as id, json_extract(value, '$[1]') as plays, json_extract(value, '$[2]') as at from json_each($1)) as k where local_tracks.id = k.id",
                    [json(rows.map(([id, count, at]) => [String(id), Number(count) || 0, Number(at) || 0]))],
                );
            },
            async setDuration(id, durationMs) {
                await conn.execute('update local_tracks set duration_ms = $2 where id = $1 and (duration_ms is null or duration_ms = 0)', [id, durationMs]);
            },
        },

        folders: {
            async list() {
                const rows = await conn.select('select * from local_folders order by added_at');
                return rows.map((r) => ({ path: r.path, addedAt: r.added_at, lastScanAt: r.last_scan_at, trackCount: r.track_count || 0 }));
            },
            async add(path) {
                await conn.execute('insert into local_folders (path, added_at) values ($1, $2) on conflict(path) do nothing', [path, now()]);
            },
            async remove(path) {
                await conn.execute('delete from local_folders where path = $1', [path]);
            },
            async setScanned(path, trackCount) {
                await conn.execute('update local_folders set last_scan_at = $2, track_count = $3 where path = $1', [path, now(), trackCount]);
            },
        },

        servers: {
            async list() {
                const rows = await conn.select('select * from servers order by added_at');
                return rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, url: r.url, username: r.username, token: r.token, salt: r.salt, addedAt: r.added_at, lastOkAt: r.last_ok_at }));
            },
            async add(s) {
                await conn.execute(
                    'insert into servers (id, kind, name, url, username, token, salt, added_at) values ($1,$2,$3,$4,$5,$6,$7,$8)',
                    [s.id, s.kind || 'subsonic', s.name, s.url, s.username, s.token, s.salt, s.addedAt || now()],
                );
            },
            async remove(id) {
                await conn.execute('delete from servers where id = $1', [id]);
            },
            async touch(id) {
                await conn.execute('update servers set last_ok_at = $2 where id = $1', [id, now()]);
            },
            // A new address (and name) for the same server: its id, its songs stay.
            async update(id, { url, name, token, salt } = {}) {
                await conn.execute('update servers set url = coalesce($2, url), name = coalesce($3, name), token = coalesce($4, token), salt = coalesce($5, salt) where id = $1',
                    [id, url ?? null, name ?? null, token ?? null, salt ?? null]);
            },
        },

        // Offline listening: one row per downloaded track (migration 5).
        offline: {
            async list() {
                const rows = await conn.select('select * from offline_tracks order by added_at');
                return rows.map((r) => { let snapshot = null; try { snapshot = r.snapshot ? JSON.parse(r.snapshot) : null; } catch { snapshot = null; } return { trackId: r.track_id, path: r.path, size: r.size || 0, coverPath: r.cover_path || null, snapshot, addedAt: r.added_at }; });
            },
            async put(row) {
                await conn.execute(
                    'insert into offline_tracks (track_id, path, size, cover_path, snapshot, added_at) values ($1,$2,$3,$4,$5,$6) on conflict(track_id) do update set path = excluded.path, size = excluded.size, cover_path = excluded.cover_path, snapshot = excluded.snapshot',
                    [row.trackId, row.path, row.size || 0, row.coverPath || null, row.snapshot ? json(row.snapshot) : null, row.addedAt || now()],
                );
            },
            async remove(ids) {
                if (ids.length) await conn.execute('delete from offline_tracks where track_id in (select value from json_each($1))', [JSON.stringify(ids)]);
            },
        },

        playLog: {
            async add(e) {
                await conn.execute(
                    'insert into play_log (track_id, ctx_key, started_at, ms_played, duration_ms, counted, synced) values ($1,$2,$3,$4,$5,$6,0)',
                    [e.trackId, e.ctxKey || null, e.startedAt, e.msPlayed, e.durationMs || 0, e.counted ? 1 : 0],
                );
            },
            // Listens read back from the Kaolu Account (account-history.js): already
            // sent (`synced`), a hundred to a statement.
            async addMany(rows) {
                for (let i = 0; i < rows.length; i += 100) {
                    const part = rows.slice(i, i + 100);
                    const marks = part.map((_, j) => `($${j * 7 + 1},$${j * 7 + 2},$${j * 7 + 3},$${j * 7 + 4},$${j * 7 + 5},$${j * 7 + 6},$${j * 7 + 7})`).join(',');
                    await conn.execute(
                        'insert into play_log (track_id, ctx_key, started_at, ms_played, duration_ms, counted, synced) values ' + marks,
                        part.flatMap((e) => [e.trackId, e.ctxKey || null, e.startedAt, e.msPlayed || 0, e.durationMs || 0, e.counted ? 1 : 0, e.synced ? 1 : 0]),
                    );
                }
            },
            async unsynced(limit = 200) {
                const rows = await conn.select('select * from play_log where synced = 0 and counted = 1 order by started_at limit $1', [limit]);
                return rows.map((r) => ({ id: r.id, trackId: r.track_id, ctxKey: r.ctx_key, startedAt: r.started_at, msPlayed: r.ms_played, durationMs: r.duration_ms }));
            },
            async markSynced(ids) {
                if (ids.length) await conn.execute('update play_log set synced = 1 where id in (select value from json_each($1))', [JSON.stringify(ids)]);
            },
            /// The listens of the songs whose id starts with `prefix` (a source taken away).
            async removeByPrefix(prefix) {
                const p = String(prefix || '');
                if (!p) return;
                await conn.execute('delete from play_log where substr(track_id, 1, $1) = $2', [p.length, p]);
            },
            async all() {
                const rows = await conn.select('select * from play_log order by started_at');
                return rows.map((r) => ({ id: r.id, trackId: r.track_id, ctxKey: r.ctx_key, startedAt: r.started_at, msPlayed: r.ms_played, durationMs: r.duration_ms, counted: !!r.counted, synced: !!r.synced }));
            },
            async recent(limit = 50) {
                const rows = await conn.select('select * from play_log where counted = 1 order by started_at desc limit $1', [limit]);
                return rows.map((r) => ({ id: r.id, trackId: r.track_id, ctxKey: r.ctx_key || null, startedAt: r.started_at, msPlayed: r.ms_played }));
            },
            // The counted ones older than `before` (ms), the latest first: Historique, a page at a time (history.js).
            async before(before, limit = 200) {
                const rows = await conn.select('select * from play_log where counted = 1 and started_at < $1 order by started_at desc limit $2', [before, limit]);
                return rows.map((r) => ({ id: r.id, trackId: r.track_id, ctxKey: r.ctx_key || null, startedAt: r.started_at, msPlayed: r.ms_played }));
            },
        },

        likes: {
            async list() {
                const rows = await conn.select('select * from likes order by created_at desc');
                return rows.map((r) => ({ trackId: r.track_id, createdAt: r.created_at, synced: !!r.synced }));
            },
            // `at`: when it was liked, for a heart read back from the Kaolu Account.
            async set(trackId, liked, at = now()) {
                if (liked) await conn.execute('insert into likes (track_id, created_at) values ($1, $2) on conflict(track_id) do nothing', [trackId, at]);
                else await conn.execute('delete from likes where track_id = $1', [trackId]);
            },
        },

        // Local playlists. Each item keeps a snapshot of its track (the
        // normalized object) so a playlist still reads and plays when its
        // server's albums have not been loaded yet.
        playlists: {
            async list() {
                const rows = await conn.select('select p.id, p.title, p.updated_at, (select count(*) from local_playlist_items i where i.playlist_id = p.id) as count from local_playlists p order by p.updated_at desc');
                return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at, count: r.count }));
            },
            async create({ id, title }) {
                await conn.execute('insert into local_playlists (id, title, updated_at) values ($1, $2, $3)', [id, title, now()]);
            },
            async rename(id, title) {
                await conn.execute('update local_playlists set title = $1, updated_at = max($2, updated_at + 1) where id = $3', [title, now(), id]);
            },
            async remove(id) {
                await transaction(['delete from local_playlist_items where playlist_id = $1', 'delete from local_playlists where id = $1'], [id]);
            },
            async items(id) {
                const rows = await conn.select('select position, track_id, snapshot from local_playlist_items where playlist_id = $1 order by position', [id]);
                return rows.map((r) => { let snapshot = null; try { snapshot = r.snapshot ? JSON.parse(r.snapshot) : null; } catch { snapshot = null; } return { position: r.position, trackId: r.track_id, snapshot }; });
            },
            // Every playlist's items in one query, by playlist id (the start: one round trip, not one each).
            async allItems() {
                const rows = await conn.select('select playlist_id, position, track_id, snapshot from local_playlist_items order by playlist_id, position');
                const out = new Map();
                for (const r of rows) {
                    let snapshot = null;
                    try { snapshot = r.snapshot ? JSON.parse(r.snapshot) : null; } catch { snapshot = null; }
                    let list = out.get(r.playlist_id);
                    if (!list) out.set(r.playlist_id, (list = []));
                    list.push({ position: r.position, trackId: r.track_id, snapshot });
                }
                return out;
            },
            async setItems(id, items) {
                // A change made here is newer than what was there, whatever this device's clock says.
                await transaction([...REPLACE_ITEMS, 'update local_playlists set updated_at = max($3, updated_at + 1) where id = $1'], [id, itemsJson(items), now()]);
            },
            // A whole version of a playlist (the account's): its title, songs and date, made if missing.
            async replace(id, { title, items, updatedAt }) {
                const at = Number.isFinite(updatedAt) ? updatedAt : now();
                await transaction([
                    'insert or rollback into local_playlists (id, title, updated_at) values ($1, $3, $4) on conflict(id) do update set title = excluded.title, updated_at = excluded.updated_at',
                    ...REPLACE_ITEMS,
                ], [id, itemsJson(items), title, at]);
            },
        },

        settings: {
            async get(key, fallback = null) {
                const rows = await conn.select('select value from settings where key = $1', [key]);
                if (!rows[0]) return fallback;
                try { return JSON.parse(rows[0].value); } catch { return fallback; }
            },
            async set(key, value) {
                await conn.execute('insert into settings (key, value) values ($1, $2) on conflict(key) do update set value = excluded.value', [key, json(value)]);
            },
        },
    };
}
