// « Historique Kaona » (src/app/history-import.js, zip-read.js, history.js accountSource) : les exports lus
// sur l'appareil (Spotify étendu et simple, ListenBrainz, CSV Last.fm et quelconques, un .zip), le seuil de
// 30 s de Spotify, l'envoi par lots, et la source « compte » de l'Historique. Les bornes de
// l'import : zip borné, champs coupés, libellé sans nom de fichier ; full, 429 et 409 de kaona-api#7, et ses
// pages par `cursor`. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { parseHistoryText, parseWhen, readHistoryFiles, sendHistoryGroup, csvRows, csvRowIter, importLabel, cut, deviceLimits, IMPORT_LIMITS, TV_MAX_FILE_BYTES } from '../src/app/history-import.js';
import { zipEntries, isZip, ZipLimitError } from '../src/app/zip-read.js';
import { readHistoryFilesOffThread } from '../src/app/history-import-thread.js';
import { answer as workerAnswer } from '../src/app/history-import-worker.js';
import fs from 'node:fs';
import { accountSource, mergeListens, createHistoryFeed } from '../src/app/history.js';

const enc = new TextEncoder();

async function deflateRaw(bytes) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')));
    return new Uint8Array(await out.arrayBuffer());
}

/// Un .zip minimal (pas de CRC : zip-read ne le vérifie pas). files: [{ name, text, store?, size? }]
/// `size` : la taille décompressée annoncée, quand on veut mentir (une bombe).
async function makeZip(files) {
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
        const raw = enc.encode(f.text);
        const data = f.store ? raw : await deflateRaw(raw);
        const name = enc.encode(f.name);
        const local = new Uint8Array(30 + name.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, f.store ? 0 : 8, true);
        const size = f.size ?? raw.length;
        lv.setUint32(18, data.length, true); lv.setUint32(22, size, true); lv.setUint16(26, name.length, true);
        local.set(name, 30);
        const c = new Uint8Array(46 + name.length);
        const cv = new DataView(c.buffer);
        cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, f.store ? 0 : 8, true);
        cv.setUint32(20, data.length, true); cv.setUint32(24, size, true); cv.setUint16(28, name.length, true);
        cv.setUint32(42, offset, true);
        c.set(name, 46);
        chunks.push(local, data);
        central.push(c);
        offset += local.length + data.length;
    }
    const csize = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, csize, true); ev.setUint32(16, offset, true);
    const all = [...chunks, ...central, end];
    const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
    let p = 0;
    for (const c of all) { out.set(c, p); p += c.length; }
    return out;
}

const T = Date.UTC(2024, 4, 10, 20, 0, 0);
const spotifyRow = (x = {}) => ({ ts: new Date(T).toISOString().replace('.000', ''), platform: 'android', ms_played: 200000, conn_country: 'FR',
    master_metadata_track_name: 'Get Lucky', master_metadata_album_artist_name: 'Daft Punk', master_metadata_album_album_name: 'Random Access Memories',
    spotify_track_uri: 'spotify:track:69kOkLUCkxIZYexIgSG8rq', episode_name: null, skipped: false, incognito_mode: false, ...x });

export async function historyImportTests(test) {
    await test('history import: the export dates (Unix, Last.fm, Spotify, ISO), UTC when the file says no zone', () => {
        assert.equal(parseWhen('1715371200'), T);
        assert.equal(parseWhen('1715371200000'), T);
        assert.equal(parseWhen('10 May 2024 20:00'), T);
        assert.equal(parseWhen('2024-05-10 20:00'), T);
        assert.equal(parseWhen('2024-05-10T22:00:00+02:00'), T);
        assert.ok(Number.isNaN(parseWhen('hier')));
    });

    await test('history import: Spotify extended, the start is ts − ms_played, under 30 s, private and podcasts left out', () => {
        const r = parseHistoryText('Streaming_History_Audio_2024.json', JSON.stringify([
            spotifyRow(),
            spotifyRow({ ms_played: 29999 }),
            spotifyRow({ incognito_mode: true }),
            spotifyRow({ master_metadata_track_name: null, master_metadata_album_artist_name: null, episode_name: 'Un épisode' }),
            spotifyRow({ ts: 'pas une date' }),
        ]));
        assert.equal(r.origin, 'spotify');
        assert.deepEqual(r.stats, { read: 5, kept: 1, short: 1, private: 1, notMusic: 1, invalid: 1, over: 0 });
        assert.deepEqual(r.listens[0], { artist: 'Daft Punk', title: 'Get Lucky', album: 'Random Access Memories', startedAt: T - 200000, msPlayed: 200000, ext: 'spotify:track:69kOkLUCkxIZYexIgSG8rq' });
    });

    await test('history import: Spotify account data (the last year, to the minute), podcasts apart', () => {
        const r = parseHistoryText('StreamingHistory_music_0.json', JSON.stringify([
            { endTime: '2024-05-10 20:00', artistName: 'Air', trackName: 'La femme d\'argent', msPlayed: 60000 },
            { endTime: '2024-05-10 20:05', artistName: 'Air', trackName: 'Sexy Boy', msPlayed: 5000 },
        ]));
        assert.equal(r.origin, 'spotify-basic');
        assert.deepEqual(r.listens, [{ artist: 'Air', title: 'La femme d\'argent', album: '', startedAt: T - 60000, msPlayed: 60000 }]);
        assert.equal(r.stats.short, 1);
        assert.equal(parseHistoryText('StreamingHistory_podcast_0.json', JSON.stringify([{ endTime: '2024-05-10 20:00', podcastName: 'P', episodeName: 'E', msPlayed: 60000 }])), null);
    });

    await test('history import: ListenBrainz as JSON, JSONL and a page of its API', () => {
        const lb = { listened_at: T / 1000, track_metadata: { artist_name: 'Justice', track_name: 'D.A.N.C.E.', release_name: '†', additional_info: { duration_ms: 242000 } } };
        const want = [{ artist: 'Justice', title: 'D.A.N.C.E.', album: '†', startedAt: T, msPlayed: 0, durationMs: 242000 }];
        assert.deepEqual(parseHistoryText('listens.json', JSON.stringify([lb])).listens, want);
        assert.deepEqual(parseHistoryText('2024/5.jsonl', JSON.stringify(lb) + '\n' + JSON.stringify({ ...lb, listened_at: T / 1000 + 300 }) + '\n').listens.length, 2);
        const page = parseHistoryText('page.json', JSON.stringify({ payload: { count: 1, listens: [lb] } }));
        assert.equal(page.origin, 'listenbrainz');
        assert.deepEqual(page.listens, want);
    });

    await test('history import: a Last.fm CSV with or without a header, any CSV with an artist, a title and a date', () => {
        let r = parseHistoryText('lucas.csv', 'Daft Punk,Discovery,One More Time,10 May 2024 20:00\n"Air","Moon Safari","Sexy Boy","10 May 2024 19:55"\n');
        assert.equal(r.origin, 'lastfm');
        assert.deepEqual(r.listens.map((l) => [l.artist, l.album, l.title, l.startedAt]), [['Daft Punk', 'Discovery', 'One More Time', T], ['Air', 'Moon Safari', 'Sexy Boy', T - 300000]]);
        r = parseHistoryText('scrobbles.csv', 'uts,utc_time,artist,artist_mbid,album,album_mbid,track,track_mbid\n1715371200,"10 May 2024, 20:00",Daft Punk,,Discovery,,One More Time,\n');
        assert.equal(r.origin, 'lastfm');
        assert.equal(r.listens[0].startedAt, T);
        r = parseHistoryText('export.csv', 'Titre;Artiste;Date\n"Lever; le jour";Lumière;2024-05-10T20:00:00Z\n;Personne;2024-05-10T20:00:00Z\n');
        assert.equal(r.origin, 'csv');
        assert.deepEqual(r.listens, [{ artist: 'Lumière', title: 'Lever; le jour', album: '', startedAt: T, msPlayed: 0 }]);
        assert.equal(r.stats.invalid, 1);
        assert.deepEqual(csvRows('a,"b ""c""",d\r\n\r\ne,f,g'), [['a', 'b "c"', 'd'], ['e', 'f', 'g']]);
        assert.equal(parseHistoryText('notes.csv', 'une,liste,de courses\n'), null);
        assert.equal(parseHistoryText('x.json', '{"bonjour": 1}'), null);
    });

    await test('history import: a Spotify .zip is opened, its videos left out, its files grouped by origin', async () => {
        const zip = await makeZip([
            { name: 'Spotify Extended Streaming History/Streaming_History_Audio_2023_0.json', text: JSON.stringify([spotifyRow({ ts: '2023-01-01T10:00:00Z' })]) },
            { name: 'Spotify Extended Streaming History/Streaming_History_Audio_2024_1.json', text: JSON.stringify([spotifyRow(), spotifyRow({ ms_played: 1000 })]), store: true },
            { name: 'Spotify Extended Streaming History/Streaming_History_Video_2024.json', text: JSON.stringify([spotifyRow()]) },
            { name: 'Spotify Extended Streaming History/ReadMeFirst_ExtendedStreamingHistory.pdf', text: '%PDF' },
        ]);
        assert.ok(isZip(zip));
        assert.equal(zipEntries(zip).length, 4);
        const r = await readHistoryFiles([{ name: 'my_spotify_data.zip', bytes: zip }, { name: 'lastfm.csv', text: 'Air,Moon Safari,Sexy Boy,10 May 2024 19:55\n' }, { name: 'photo.png', text: 'x' }]);
        assert.deepEqual(r.groups.map((g) => [g.origin, g.files.length, g.listens.length, g.stats.short]), [['spotify', 2, 2, 1], ['lastfm', 1, 1, 0]]);
        assert.equal(r.groups[0].first, Date.parse('2023-01-01T10:00:00Z') - 200000, 'sorted, the oldest first');
        assert.deepEqual(r.skipped, ['photo.png']);
    });

    await test('history import: sent in batches of 1 000 to one import, the counts added up', async () => {
        const calls = [];
        const kaona = {
            async historyImportStart(b) { calls.push(['start', b.origin]); return { import: { id: 'imp_1' } }; },
            async historyImportAdd(id, listens) { calls.push(['add', id, listens.length]); return { added: listens.length - 1, merged: 1, known: 0, refused: 0 }; },
        };
        const listens = Array.from({ length: 2500 }, (_, i) => ({ artist: 'A', title: 'T' + i, startedAt: T + i }));
        const seen = [];
        const r = await sendHistoryGroup({ kaona, group: { origin: 'spotify', listens }, onProgress: (p) => seen.push(p.done) });
        assert.deepEqual(calls, [['start', 'spotify'], ['add', 'imp_1', 1000], ['add', 'imp_1', 1000], ['add', 'imp_1', 500]]);
        assert.deepEqual(r, { id: 'imp_1', added: 2497, merged: 3, known: 0, refused: 0, full: false, stopped: false, sent: 2500 });
        assert.deepEqual(seen, [1000, 2000, 2500]);
        // Le même fichier une seconde fois : rien d'apporté, l'import vide est effacé.
        const undone = [];
        const again = await sendHistoryGroup({ group: { origin: 'spotify', listens: listens.slice(0, 10) }, kaona: {
            async historyImportStart() { return { import: { id: 'imp_2' } }; },
            async historyImportAdd(id, l) { return { added: 0, merged: 0, known: l.length, refused: 0 }; },
            async historyImportUndo(id) { undone.push(id); return { removed: 0, kept: 0 }; },
        } });
        assert.deepEqual(again, { id: null, added: 0, merged: 0, known: 10, refused: 0, full: false, stopped: false, sent: 10 });
        assert.deepEqual(undone, ['imp_2']);
    });

    await test('history import: the account source of Historique, silent on a kaona-api without the route', async () => {
        let asked = 0;
        const old = accountSource({ kaona: { async historyPage() { asked++; throw Object.assign(new Error('introuvable'), { status: 404 }); } } });
        assert.deepEqual(await old.page(0), { items: [], more: false });
        assert.deepEqual(await old.page(0), { items: [], more: false });
        assert.equal(asked, 1, 'asked once');
        const src = accountSource({ limit: 2, kaona: { async historyPage({ before, limit }) {
            assert.equal(limit, 2);
            return before ? { listens: [], next: null } : { listens: [{ at: T, artist: 'Daft Punk', title: 'Get Lucky', album: 'RAM' }, { at: T - 60000, artist: 'Air', title: '' }], next: T - 60000 };
        } } });
        const p = await src.page(0);
        assert.deepEqual(p.items, [{ source: 'account', at: T, title: 'Get Lucky', artist: 'Daft Punk', album: 'RAM', durationMs: 0 }]);
        assert.equal(p.more, true);
        assert.equal(p.oldest, T - 60000);
        // La copie du compte d'une écoute de cet appareil : une seule ligne, celle de l'appareil.
        const merged = mergeListens([{ source: 'device', at: T, title: 'Get Lucky', artist: 'Daft Punk' }, ...p.items]);
        assert.deepEqual(merged.map((m) => [m.source, m.sources]), [['device', ['device', 'account']]]);
    });

    // ----- Bornes de l'import local -----------------------------------------------

    await test('history import bounds: names cut at 300 characters (never half an emoji), over 24 h played is not a listen', () => {
        const long = 'x'.repeat(299) + '🎵' + 'y'.repeat(5000);
        assert.equal(cut(long).length, 299, 'the emoji at 299–300 is not split');
        assert.equal(cut('a'.repeat(300)).length, 300);
        const r = parseHistoryText('Streaming_History_Audio_2024.json', JSON.stringify([
            spotifyRow({ master_metadata_track_name: 'T'.repeat(10000), master_metadata_album_artist_name: 'A'.repeat(400), master_metadata_album_album_name: 'B'.repeat(301) }),
            spotifyRow({ ms_played: 86400001 }),
            spotifyRow({ ms_played: '1e999' }),
            spotifyRow({ ms_played: 86400000, ts: '2024-05-11T20:00:00Z' }),
        ]));
        assert.equal(r.stats.kept, 2);
        assert.equal(r.stats.invalid, 2, 'more than 24 h, or 1e999: unreadable, not clamped');
        const [a, b] = r.listens;
        assert.deepEqual([a.title.length, a.artist.length, a.album.length], [300, 300, 300]);
        assert.equal(b.msPlayed, 86400000);
        assert.equal(b.startedAt, Date.parse('2024-05-11T20:00:00Z') - 86400000);
        // Spotify (données du compte) et un CSV : les mêmes bornes.
        const basic = parseHistoryText('StreamingHistory_music_0.json', JSON.stringify([{ endTime: '2024-05-10 20:00', artistName: 'Air', trackName: 'S'.repeat(999), msPlayed: 9e15 }]));
        assert.equal(basic.stats.invalid, 1);
        const csv = parseHistoryText('export.csv', `artist,title,album,date\n${'Z'.repeat(800)},Titre,,2024-05-10T20:00:00Z\n`);
        assert.equal(csv.listens[0].artist.length, 300);
    });

    await test('history import bounds: ext only when it is exactly a Spotify track URI; a ListenBrainz duration over 24 h is dropped, not the listen', () => {
        const uris = ['spotify:track:69kOkLUCkxIZYexIgSG8rq', 'spotify:track:69kOkLUCkxIZYexIgSG8rq<script>', 'spotify:track:abc', 'spotify:episode:69kOkLUCkxIZYexIgSG8rq', 'spotify:track:69kOkLUCkxIZYexIgSG8r!'];
        const r = parseHistoryText('Streaming_History_Audio_2024.json', JSON.stringify(uris.map((u) => spotifyRow({ spotify_track_uri: u }))));
        assert.deepEqual(r.listens.map((l) => l.ext), ['spotify:track:69kOkLUCkxIZYexIgSG8rq', undefined, undefined, undefined, undefined]);
        assert.equal(r.stats.kept, 5, 'the listen stays, only ext goes');
        const lb = (d) => ({ listened_at: T / 1000, track_metadata: { artist_name: 'Justice', track_name: 'Genesis', additional_info: { duration_ms: d } } });
        const l = parseHistoryText('listens.json', JSON.stringify([lb(86400001), lb('1e999'), lb(-5), lb(234000)])).listens;
        assert.deepEqual(l.map((x) => x.durationMs), [undefined, undefined, undefined, 234000]);
    });

    await test('zip bounds: a header that lies about its size stops the inflate at the declared size (the bytes are counted)', async () => {
        // 2 Mo de zéros annoncés comme 100 octets : 2 Ko compressés.
        const zip = await makeZip([{ name: 'Streaming_History_Audio_2024.json', text: '0'.repeat(2 * 1024 * 1024), size: 100 }]);
        assert.ok(zip.length < 10000);
        const budget = { left: 10 * 1024 * 1024 };
        const [e] = zipEntries(zip, { budget });
        await assert.rejects(e.read(), (err) => err instanceof ZipLimitError && err.limit === 'file');
        assert.equal(budget.left, 10 * 1024 * 1024, 'nothing counted as read');
        // Honnête, la même chose passe.
        const ok = await makeZip([{ name: 'a.json', text: '0'.repeat(300000) }]);
        const b2 = { left: 1000000 };
        assert.equal((await zipEntries(ok, { budget: b2 })[0].read()).length, 300000);
        assert.equal(b2.left, 700000);
    });

    await test('zip bounds: one file over maxFileBytes, all of them over the budget, too many entries, a truncated file', async () => {
        const zip = await makeZip([{ name: 'a.json', text: 'a'.repeat(6000) }, { name: 'b.json', text: 'b'.repeat(6000), store: true }, { name: 'c.json', text: 'c'.repeat(6000) }]);
        // Par fichier : refusé avant de décompresser.
        await assert.rejects(zipEntries(zip, { maxFileBytes: 5000 })[0].read(), (err) => err instanceof ZipLimitError && err.limit === 'file');
        // Tous ensemble : le budget partagé.
        const budget = { left: 13000 };
        const es = zipEntries(zip, { budget });
        assert.equal((await es[0].read()).length, 6000);
        assert.equal((await es[1].read()).length, 6000, 'stored files count too');
        await assert.rejects(es[2].read(), (err) => err instanceof ZipLimitError && err.limit === 'total');
        assert.equal(budget.left, 1000);
        // Trop de fichiers : rien n'est listé.
        assert.throws(() => zipEntries(zip, { maxEntries: 2 }), (err) => err instanceof ZipLimitError && err.limit === 'entries');
        // Un fichier dont les données dépassent la fin du zip.
        const cut2 = await makeZip([{ name: 'a.json', text: 'a'.repeat(6000), store: true }]);
        const broken = cut2.slice();
        new DataView(broken.buffer).setUint32(broken.length - 22 - (46 + 'a.json'.length) + 20, 999999, true); // la taille compressée, dans le répertoire
        await assert.rejects(zipEntries(broken)[0].read(), /tronqué/);
    });

    await test('history import bounds: too big is told apart from not recognised; a big file is not even read', async () => {
        const zip = await makeZip([
            { name: 'Streaming_History_Audio_2023.json', text: JSON.stringify([spotifyRow({ ts: '2023-01-01T10:00:00Z' })]) },
            { name: 'Streaming_History_Audio_2024.json', text: JSON.stringify(Array.from({ length: 200 }, () => spotifyRow())) },
        ]);
        let readBig = false;
        const big = { name: 'huge.csv', size: 50000, async arrayBuffer() { readBig = true; return new ArrayBuffer(50000); } };
        const r = await readHistoryFiles([{ name: 'my_spotify_data.zip', bytes: zip }, big, { name: 'photo.png', text: 'x' }], { maxFileBytes: 20000 });
        assert.equal(readBig, false, 'its size says it is too big: never read');
        assert.deepEqual(r.tooBig, ['Streaming_History_Audio_2024.json', 'huge.csv']);
        assert.deepEqual(r.skipped, ['photo.png']);
        assert.equal(r.groups[0].listens.length, 1);
        assert.equal(r.capped, false);
        // Un zip qui compte trop de fichiers : trop gros, pas « pas reconnu ».
        const many = await readHistoryFiles([{ name: 'x.zip', bytes: zip }], { maxEntries: 1 });
        assert.deepEqual([many.tooBig, many.skipped], [['x.zip'], []]);
        // Le budget total, partagé entre les fichiers.
        const csv = (n) => ({ name: `f${n}.csv`, text: 'artist,title,date\n' + `Air,Sexy Boy ${n},2024-05-10T20:00:00Z\n`.repeat(100) });
        const tot = await readHistoryFiles([csv(1), csv(2), csv(3)], { maxTotalBytes: 9000 });
        assert.deepEqual(tot.tooBig, ['f3.csv']);
    });

    await test('history import bounds: no more than maxListens kept, the rest counted and said', async () => {
        const rows = (n, y) => JSON.stringify(Array.from({ length: n }, (_, i) => spotifyRow({ ts: `${y}-01-01T10:${String(i % 60).padStart(2, '0')}:00Z` })));
        const r = await readHistoryFiles([{ name: 'Streaming_History_Audio_2022.json', text: rows(30, 2022) }, { name: 'Streaming_History_Audio_2023.json', text: rows(30, 2023) }, { name: 'Streaming_History_Audio_2024.json', text: rows(30, 2024) }], { maxListens: 50 });
        assert.equal(r.groups[0].listens.length, 50);
        assert.equal(r.groups[0].stats.over, 10);
        assert.equal(r.capped, true);
        assert.equal(r.groups[0].files.length, 2, 'the third file is not read at all');
    });

    await test('history import: the label sent to the account is the dates, never a file name', () => {
        const g = { origin: 'spotify', files: ['lucas_pseudo_spotify.json'], first: Date.UTC(2014, 2, 3), last: Date.UTC(2026, 10, 30) };
        assert.equal(importLabel(g), '2014-03 → 2026-11');
        assert.equal(importLabel({ ...g, last: Date.UTC(2014, 2, 28) }), '2014-03');
        assert.equal(importLabel({ files: ['x.json'] }), '');
        assert.ok(!/lucas|json/.test(importLabel(g)));
    });

    // ----- Envoi : full, 429, 409 -------------------------------------------------

    const listensOf = (n) => Array.from({ length: n }, (_, i) => ({ artist: 'A', title: 'T' + i, startedAt: T + i }));
    const httpError = (status, msg = 'non') => Object.assign(new Error(msg), { status });

    await test('history import send: full stops the sending, says so, and still tidies an import that brought nothing', async () => {
        const calls = [];
        const r = await sendHistoryGroup({ group: { origin: 'spotify', listens: listensOf(2500) }, kaona: {
            async historyImportStart() { return { import: { id: 'imp_f' } }; },
            async historyImportAdd(id, l) { calls.push(l.length); return calls.length === 1 ? { added: 1000, merged: 0, known: 0, refused: 0 } : { added: 400, merged: 2, known: 0, refused: 598, full: true }; },
        } });
        assert.deepEqual(calls, [1000, 1000], 'nothing sent after full');
        assert.deepEqual(r, { id: 'imp_f', added: 1400, merged: 2, known: 0, refused: 598, full: true, stopped: false, sent: 2000 });
        const undone = [];
        const empty = await sendHistoryGroup({ group: { origin: 'csv', listens: listensOf(10) }, kaona: {
            async historyImportStart() { return { import: { id: 'imp_e' } }; },
            async historyImportAdd() { return { added: 0, merged: 0, known: 0, refused: 10, full: true }; },
            async historyImportUndo(id) { undone.push(id); return {}; },
        } });
        assert.deepEqual([empty.id, empty.full, undone], [null, true, ['imp_e']]);
    });

    await test('history import send: a 429 waits, then goes on with a batch half as big; a 409 waits less', async () => {
        const sizes = [];
        const waits = [];
        const told = [];
        let n = 0;
        const r = await sendHistoryGroup({ group: { origin: 'spotify', listens: listensOf(1500) },
            sleep: async (ms) => { waits.push(ms); },
            onWait: (w) => told.push([w.status, w.attempt]),
            kaona: {
                async historyImportStart() { return { import: { id: 'imp_r' } }; },
                async historyImportAdd(id, l) {
                    sizes.push(l.length);
                    n++;
                    if (n === 1) throw httpError(429, 'trop lourd');
                    if (n === 3) throw httpError(409, 'annulation en cours');
                    return { added: l.length, merged: 0, known: 0, refused: 0 };
                },
            } });
        assert.deepEqual(sizes, [1000, 500, 500, 500, 500]);
        assert.deepEqual(waits, [65000, 15000]);
        assert.deepEqual(told, [[429, 1], [409, 1]]);
        assert.equal(r.added, 1500);
        assert.equal(r.sent, 1500);
    });

    await test('history import send: past the retries, the error carries what was kept; creating the import is never retried', async () => {
        let adds = 0;
        const err = await sendHistoryGroup({ group: { origin: 'spotify', listens: listensOf(3000) }, sleep: async () => {}, kaona: {
            async historyImportStart() { return { import: { id: 'imp_g' } }; },
            async historyImportAdd(id, l) { adds++; if (adds === 1) return { added: l.length, merged: 0, known: 0, refused: 0 }; throw httpError(429); },
        } }).then(() => null, (e) => e);
        assert.equal(err.status, 429);
        assert.equal(err.stage, 'add');
        assert.equal(adds, 4, 'one batch, then three tries of the next');
        assert.deepEqual(err.partial, { id: 'imp_g', added: 1000, merged: 0, known: 0, refused: 0, full: false, sent: 1000 });
        let starts = 0;
        const e2 = await sendHistoryGroup({ group: { origin: 'spotify', listens: listensOf(5) }, sleep: async () => { throw new Error('no wait'); }, kaona: {
            async historyImportStart() { starts++; throw httpError(429, "trop d'imports aujourd'hui"); },
            async historyImportAdd() { throw new Error('never'); },
        } }).then(() => null, (e) => e);
        assert.deepEqual([e2.status, e2.stage, starts], [429, 'start', 1]);
        // Une autre erreur (400, réseau) : pas de nouvel essai.
        let tries = 0;
        const e3 = await sendHistoryGroup({ group: { origin: 'spotify', listens: listensOf(5) }, sleep: async () => {}, kaona: {
            async historyImportStart() { return { import: { id: 'imp_h' } }; },
            async historyImportAdd() { tries++; throw httpError(400); },
        } }).then(() => null, (e) => e);
        assert.deepEqual([e3.status, tries], [400, 1]);
    });

    await test('history import send: Stop during a wait ends it at once, what was sent stays', async () => {
        const stopper = new AbortController();
        let adds = 0;
        const r = await sendHistoryGroup({ group: { origin: 'spotify', listens: listensOf(2000) }, signal: stopper.signal, waitMs: 60000,
            onWait: () => setTimeout(() => stopper.abort(), 5),
            kaona: {
                async historyImportStart() { return { import: { id: 'imp_s' } }; },
                async historyImportAdd(id, l) { adds++; if (adds === 2) throw httpError(429); return { added: l.length, merged: 0, known: 0, refused: 0 }; },
            } });
        assert.deepEqual([r.stopped, r.added, r.sent, adds], [true, 1000, 1000, 2]);
    });

    // ----- Les pages de l'historique du compte : cursor --------------------------

    /// Un kaona-api#7 : du plus récent au plus ancien, `cursor` « début:id » exact, `before` seul va au bout de l'instant.
    function fakeServer(listens, { withCursor = true } = {}) {
        const all = listens.map((l, i) => ({ ...l, id: i + 1 })).sort((a, b) => b.at - a.at || b.id - a.id);
        const asked = [];
        return { asked, async historyPage({ before = 0, cursor = '', limit = 100 }) {
            asked.push(cursor ? 'cursor:' + cursor : 'before:' + before);
            let rows;
            if (cursor) {
                const [at, id] = cursor.split(':').map(Number);
                rows = all.filter((r) => r.at < at || (r.at === at && r.id < id)).slice(0, limit);
            } else {
                const until = before || Infinity;
                rows = all.filter((r) => r.at < until).slice(0, limit);
                if (withCursor && rows.length === limit) rows.push(...all.filter((r) => r.at === rows[limit - 1].at && r.id < rows[limit - 1].id));
            }
            const more = rows.length >= limit;
            const end = rows[rows.length - 1];
            const out = { listens: rows.map(({ id, ...l }) => l), next: more ? end.at : null };
            if (withCursor) out.cursor = more ? `${end.at}:${end.id}` : null;
            return out;
        } };
    }

    async function readAll(feed) {
        const got = [];
        for (let i = 0; i < 100; i++) {
            const { entries, done } = await feed.next();
            got.push(...entries);
            if (done) break;
        }
        return got;
    }

    await test('history account pages: the cursor resumes between listens of the same instant, each listen comes out once', async () => {
        const M = 60000;
        // Des instants partagés de part et d'autre des pages de 3 : 4 écoutes à T − 10 min, 4 à T − 40 min.
        const at = [T, T, T - 10 * M, T - 10 * M, T - 10 * M, T - 10 * M, T - 20 * M, T - 30 * M, T - 30 * M, T - 40 * M, T - 40 * M, T - 40 * M, T - 40 * M, T - 50 * M];
        const listens = at.map((a, i) => ({ at: a, artist: 'Artiste ' + i, title: 'Titre ' + i }));
        const server = fakeServer(listens);
        const feed = createHistoryFeed({ sources: [accountSource({ kaona: server, limit: 3 })], batch: 5 });
        const got = await readAll(feed);
        assert.deepEqual(got.map((e) => e.title).sort(), listens.map((l) => l.title).sort(), 'all of them, none twice');
        assert.ok(feed.done);
        assert.equal(server.asked[0], 'before:0');
        assert.ok(server.asked.slice(1).every((a) => a.startsWith('cursor:')), 'then the cursor, never before');
        // Une page entière d'un seul instant : la suivante est lue, rien n'est perdu.
        const same = [T, T - M, T - 2 * M, ...Array(7).fill(T - 3 * M), T - 4 * M].map((a, i) => ({ at: a, artist: 'A', title: 'Écoute ' + i }));
        const s2 = fakeServer(same);
        const got2 = await readAll(createHistoryFeed({ sources: [accountSource({ kaona: s2, limit: 3 })] }));
        assert.deepEqual(got2.map((e) => e.title).sort(), same.map((l) => l.title).sort());
        assert.ok(s2.asked.length >= 4, 'a page of one instant was read through');
    });

    await test('history account pages: a kaona-api without cursor still pages by before', async () => {
        const listens = Array.from({ length: 7 }, (_, i) => ({ at: T - i * 60000, artist: 'A', title: 'Titre ' + i }));
        const server = fakeServer(listens, { withCursor: false });
        const got = await readAll(createHistoryFeed({ sources: [accountSource({ kaona: server, limit: 3 })] }));
        assert.equal(got.length, 7);
        assert.ok(server.asked.every((a) => a.startsWith('before:')));
    });

    // La lecture dans un Worker, la page libre ; repli dans la page sans Worker.
    const someFiles = () => [{ name: 'lastfm.csv', text: 'Air,Moon Safari,Sexy Boy,10 May 2024 19:55\nAir,Moon Safari,La Femme d’argent,10 May 2024 19:50\n' }, { name: 'photo.png', text: 'x' }];
    // Un faux Worker qui répond comme le vrai (answer() de history-import-worker.js), de façon asynchrone.
    function fakeWorker({ fail = null, reply = null } = {}) {
        const w = { posted: [], terminated: 0, terminate() { this.terminated++; } };
        w.postMessage = (data) => {
            w.posted.push(data);
            setTimeout(async () => {
                if (fail === 'load') { w.onerror({ preventDefault() { w.prevented = true; } }); return; }
                // Le vrai Worker s'annonce dès qu'il est chargé (history-import-worker.js).
                w.onmessage({ data: { ready: true } });
                if (fail === 'crash') { w.onerror({ preventDefault() { w.prevented = true; } }); return; }
                if (fail === 'garbled') { w.onmessageerror({}); return; }
                w.onmessage({ data: reply || await workerAnswer(data) });
            }, 0);
        };
        return w;
    }
    await test('history import worker: the files are read in the worker, same result as in the page, the worker stopped', async () => {
        const w = fakeWorker();
        let inPage = 0;
        const got = await readHistoryFilesOffThread(someFiles(), { maxListens: 10 }, { makeWorker: () => w, inPage: () => { inPage++; return null; } });
        assert.deepEqual(got, await readHistoryFiles(someFiles(), { maxListens: 10 }));
        assert.equal(got.groups[0].listens.length, 2);
        assert.equal(inPage, 0, 'not read twice');
        assert.equal(w.terminated, 1);
        assert.deepEqual(w.posted[0].limits, { maxListens: 10 });
    });
    await test('history import worker: no worker, one that cannot be made or does not load: read in the page', async () => {
        const direct = await readHistoryFiles(someFiles());
        assert.deepEqual(await readHistoryFilesOffThread(someFiles(), {}, { makeWorker: () => null }), direct);
        assert.deepEqual(await readHistoryFilesOffThread(someFiles(), {}, { makeWorker: () => { throw new Error('CSP'); } }), direct);
        const w = fakeWorker({ fail: 'load' });
        assert.deepEqual(await readHistoryFilesOffThread(someFiles(), {}, { makeWorker: () => w }), direct);
        assert.equal(w.terminated, 1);
        assert.ok(w.prevented, 'the load error is handled, not thrown at the page');
        const throwsOnPost = { terminated: 0, terminate() { this.terminated++; }, postMessage() { throw new Error('DataCloneError'); } };
        assert.deepEqual(await readHistoryFilesOffThread(someFiles(), {}, { makeWorker: () => throwsOnPost }), direct);
        assert.equal(throwsOnPost.terminated, 1);
    });
    await test('history import worker: a reading error from the worker stays an error, not read again in the page', async () => {
        const w = fakeWorker({ reply: { ok: false, message: 'fichier illisible' } });
        let inPage = 0;
        await assert.rejects(readHistoryFilesOffThread(someFiles(), {}, { makeWorker: () => w, inPage: () => { inPage++; return null; } }), /fichier illisible/);
        assert.equal(inPage, 0);
        assert.equal(w.terminated, 1);
        const bad = await workerAnswer({ files: [{ name: 'x.json', get bytes() { throw new Error('boom'); } }] });
        assert.equal(bad.ok, true, 'an unreadable file is skipped, as in the page');
        assert.deepEqual(bad.result.skipped, ['x.json']);
    });
    await test('history import worker: a worker that started then fell (trapped file, memory) is not replayed in the page', async () => {
        for (const fail of ['crash', 'garbled']) {
            const w = fakeWorker({ fail });
            let inPage = 0;
            await assert.rejects(readHistoryFilesOffThread(someFiles(), {}, { makeWorker: () => w, inPage: () => { inPage++; return null; } }), /lecture interrompue/, fail);
            assert.equal(inPage, 0, fail + ': the page does not do the same work on its own thread');
            assert.equal(w.terminated, 1);
        }
        const worker = fs.readFileSync('src/app/history-import-worker.js', 'utf8');
        assert.match(worker, /self\.postMessage\(\{ ready: true \}\)/, 'the real worker says it has started');
    });
    await test('history import bounds: a huge CSV is read row by row and stops at the room left', () => {
        // 300 000 lignes : sans plafond, csvRows en ferait 300 000 tableaux ; ici on s'arrête à la place restante.
        const big = 'artist,title,date\n' + 'Air,Sexy Boy,2024-05-10T20:00:00Z\n'.repeat(300000);
        let pulled = 0;
        const it = csvRowIter(big);
        for (const _ of it) { if (++pulled >= 3) break; }
        assert.equal(pulled, 3, 'rows come one at a time');
        assert.equal(csvRows(big, { maxRows: 5 }).length, 5);
        assert.equal(csvRows(big, { maxRows: 0 }).length, 0);
        const r = parseHistoryText('big.csv', big, { room: 1000 });
        assert.equal(r.listens.length, 1000);
        assert.equal(r.stats.read, 1001, 'not one row more than needed is read');
        assert.equal(r.stats.over, 1);
        // Sans en-tête (lastfm-to-csv), la première ligne compte, et s'arrête aussi.
        const noHead = 'Air,Moon Safari,Sexy Boy,10 May 2024 19:55\n'.repeat(50);
        const r2 = parseHistoryText('lastfm.csv', noHead, { room: 10 });
        assert.equal(r2.origin, 'lastfm');
        assert.equal(r2.listens.length, 10);
        assert.equal(r2.stats.read, 11);
        const r3 = parseHistoryText('lastfm.csv', 'Air,Moon Safari,Sexy Boy,10 May 2024 19:55\n', { room: 0 });
        assert.equal(r3.listens.length, 0);
        assert.equal(r3.stats.over, 1);
    });
    await test('history import bounds: a single file over 64 MB is refused on Google TV, 128 MB elsewhere', async () => {
        assert.deepEqual(deviceLimits({ tv: false }), {});
        assert.equal(deviceLimits({ tv: true }).maxFileBytes, TV_MAX_FILE_BYTES);
        assert.ok(TV_MAX_FILE_BYTES < IMPORT_LIMITS.maxFileBytes);
        // Un fichier qui déclare 70 Mo : pas lu sur la TV, pas même ouvert.
        const huge = { name: 'Streaming_History_Audio_2024.json', size: 70 * 1024 * 1024, arrayBuffer() { throw new Error('read'); } };
        assert.deepEqual((await readHistoryFiles([huge], deviceLimits({ tv: true }))).tooBig, ['Streaming_History_Audio_2024.json']);
        assert.deepEqual((await readHistoryFiles([huge], deviceLimits({ tv: false }))).skipped, ['Streaming_History_Audio_2024.json'], 'elsewhere it is opened (and here fails to read)');
    });
    await test('history import worker: the view reads through the worker, written so that Vite builds it', () => {
        const view = fs.readFileSync('src/app/history-import-view.js', 'utf8');
        assert.match(view, /await readHistoryFilesOffThread\(files, deviceLimits\(\{ tv: isAndroidTv\(\) \}\)\)/);
        assert.doesNotMatch(view, /readHistoryFiles\(files\)/);
        const thread = fs.readFileSync('src/app/history-import-thread.js', 'utf8');
        assert.match(thread, /new Worker\(new URL\('\.\/history-import-worker\.js', import\.meta\.url\), \{ type: 'module' \}\)/);
        assert.doesNotMatch(fs.readFileSync('src/app/history-import.js', 'utf8'), /new Worker/, 'the worker does not import itself');
    });
}
