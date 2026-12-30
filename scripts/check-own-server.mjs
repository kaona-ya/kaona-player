// A session goes to the server it was made for: the spare address of a Jellyfin checked when it takes over, the
// server's Id learned again at each sign-in (library.js, sources/jellyfin.js), redirections kept to the host asked
// for (player/own-host.js). Each stand-in server writes down what it was sent. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { fetch as pluginFetch } from '@tauri-apps/plugin-http';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createLibrary } from '../src/app/library.js';
import { addressMoved } from '../src/sources/answering.js';
import { createJellyfin, finishQuickConnect } from '../src/sources/jellyfin.js';
import { createPlex, plexServers } from '../src/sources/plex.js';
import { createWebPlatform } from '../video/src/hosts/host-web.js';
import { createKaonaClient as createVideoAccount } from '../video/src/kaona-client/index.js';
import { quickConnectExchange, signInJellyfin } from '../video/src/sources/jellyfin.js';
import { ownHostFetch, ownHostPageFetch } from '../player/own-host.js';
import { runSharedSync } from '../player/shell-lib.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await settle(10); } return false; };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

/// A Jellyfin: its Id, the sessions it takes (`tokens`), its albums. `got`: the sessions and passwords it was sent.
/// `emby`: an Emby, the same under /emby.
function jellyfin(id, { tokens = [], albums = [], emby = false } = {}) {
    const got = [];
    let n = 0;
    return {
        id, tokens, got,
        async answer(url, init = {}) {
            const u = new URL(url);
            if (emby && !u.pathname.startsWith('/emby/')) return json({}, 404);
            if (emby) u.pathname = u.pathname.slice(5);
            const token = (/Token="([^"]*)"/.exec(new Headers(init.headers).get('authorization') || '') || [])[1] || '';
            if (token) got.push(token);
            if (u.pathname === '/System/Info/Public') return json({ Id: id, ProductName: emby ? 'Emby Server' : 'Jellyfin Server', ServerName: 'nas' });
            if (u.pathname.endsWith('/Images/Primary')) return new Response('img', { status: albums.includes(u.pathname.split('/')[2]) ? 200 : 404 });
            if (u.pathname === '/Users/AuthenticateByName') {
                got.push(JSON.parse(init.body).Pw);
                tokens.push(`${id}-session-${++n}`);
                return json({ AccessToken: tokens.at(-1), User: { Id: 'u1', Name: 'ann' } });
            }
            if (!tokens.includes(token)) return json({}, 401);
            return json({ Items: albums.map((x) => ({ Id: x, Name: 'Album ' + x[0], Type: 'MusicAlbum', ImageTags: { Primary: 't' } })), TotalRecordCount: albums.length });
        },
    };
}
/// A Plex: the tokens it takes, one album.
function plex(tokens = []) {
    const got = [];
    return {
        tokens, got,
        async answer(u, init = {}) {
            const token = new Headers(init.headers).get('x-plex-token') || '';
            if (token) got.push(token);
            if (u.pathname === '/identity') return json({ MediaContainer: { machineIdentifier: 'm1' } });
            if (!tokens.includes(token)) return json({}, 401);
            if (u.pathname === '/library/sections') return json({ MediaContainer: { Directory: [{ key: '3', type: 'artist' }] } });
            return json({ MediaContainer: { Metadata: u.pathname.endsWith('/albums') ? [{ ratingKey: '100', title: 'Album', parentTitle: 'X' }] : [] } });
        },
    };
}
/// An address that leads to another one, path and query kept.
const leadsTo = (origin) => ({ answer: async (u) => new Response(null, { status: 302, headers: { location: origin + u.pathname + u.search } }) });
const HOME = 'http://192.0.2.10:8096';
const AWAY = 'https://music.example.org';
const ALBUMS = ['a'.repeat(32), 'b'.repeat(32)];

/// A device with one row at HOME, a Jellyfin or another `kind`. `at`: origin -> server, changed during the test (none: no answer).
async function device(at, { key = '', spare = '', token = 'first', cached = false, kind = 'jellyfin' } = {}) {
    const db = createLocalDb({ storage: memoryStorage() });
    await db.servers.add({ id: 's1', kind, name: 'Home', url: HOME, username: 'ann', token, salt: 'u1' });
    if (key) await db.settings.set('sources:state', { keys: { s1: key } });
    if (spare) await db.settings.set('servers:spare', { s1: spare });
    if (cached) await db.settings.set('cache:albums:s1', ALBUMS.map((id) => ({ id, name: 'Album ' + id[0], artist: 'X', coverArt: id })));
    const fetchImpl = ownHostFetch(async (url, init) => {
        const u = new URL(String(url));
        if (!at[u.origin]) throw new Error('error sending request for url');
        const res = await at[u.origin].answer(u, init);
        Object.defineProperty(res, 'url', { value: u.href });
        return res;
    }, { say: addressMoved });
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl };
    const library = createLibrary({ db, platform, kaona: createKaonaClient({ db }) });
    await library.load();
    const idKept = async () => ((await db.settings.get('sources:state', {})).keys || {}).s1 || '';
    // The library asked again (a pull to refresh): whether it came.
    let failed = 0;
    library.onChange((what) => { if (what === 'server-error') failed++; });
    const reload = async () => { const before = failed; await library.refreshServers(); return failed === before; };
    return { db, library, idKept, reload };
}
const quietly = async (run) => { const { warn } = console; console.warn = () => {}; try { return await run(); } finally { console.warn = warn; } };

/// What Rust does with the plugin's requests, from `sites` (address -> { status, location }): followed by itself unless
/// told not to, as reqwest does (`Authorization` and the cookies stay behind when the host changes, `Referer` is said).
function rust(sites) {
    const asked = [];
    const configs = new Map();
    const held = new Map();
    let last = 0;
    return {
        asked, held,
        async invoke(cmd, args, options) {
            if (cmd === 'plugin:http|fetch') { configs.set(++last, { ...JSON.parse(decodeURIComponent(options.headers['client-config'])), body: new TextDecoder().decode(args) }); return last; }
            if (cmd === 'plugin:http|fetch_cancel_body') { held.delete(args.rid); return null; }
            if (cmd === 'plugin:http|fetch_read_body') { // one piece, then the end
                if (held.get(args.rid).read) { held.delete(args.rid); return Uint8Array.of(1).buffer; }
                held.get(args.rid).read = true;
                return Uint8Array.of(120, 0).buffer;
            }
            assert.equal(cmd, 'plugin:http|fetch_send');
            const { url, method, headers, body, maxRedirections } = configs.get(args.rid);
            let at = new URL(url);
            let sent = Object.fromEntries(headers.map(([k, v]) => [k.toLowerCase(), v]));
            for (let n = 0; ; n++) {
                asked.push({ url: at.href, method, headers: sent, body });
                const site = sites[at.href] || { status: 200 };
                if (!site.location || maxRedirections === 0 || n > 10) {
                    const rid = ++last;
                    held.set(rid, { url: at.href });
                    return { status: site.status, statusText: '', headers: site.location ? [['location', site.location]] : [], url: at.href, rid };
                }
                const to = new URL(site.location, at);
                sent = { ...sent, referer: at.href };
                if (to.host !== at.host) { delete sent.authorization; delete sent.cookie; }
                at = to;
            }
        },
    };
}
async function inApp(side, run) {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: side }, configurable: true, writable: true });
    try { return await run(ownHostFetch(pluginFetch, { say: addressMoved })); } finally {
        if (before) Object.defineProperty(globalThis, 'window', before); else delete globalThis.window;
    }
}
const SESSION = { Authorization: 'Bearer made-up', 'X-Plex-Token': 'made-up', 'X-Emby-Token': 'made-up', 'X-Emby-Authorization': 'MediaBrowser Token="made-up"', 'X-Jellyfin-Token': 'made-up', 'X-Api-Key': 'made-up' };
const named = (headers) => Object.keys(SESSION).map((k) => k.toLowerCase()).filter((k) => headers[k]);
const ALL = Object.keys(SESSION).map((k) => k.toLowerCase());

export async function ownServerTests(test) {
    await test('own server: a Jellyfin installed again at its address, signed in again: its new Id is kept, its other address taken', async () => {
        const again = jellyfin('jf-new', { albums: ALBUMS });
        const at = { [HOME]: again, [AWAY]: again };
        const { library, idKept, db } = await device(at, { key: 'jf-old' });
        await db.settings.set('servers:jfid', { s1: 'jf-old' });
        await assert.rejects(library.setSpareUrl('s1', AWAY), /autre serveur Jellyfin/, 'before the sign-in, the Id it knows');
        await library.reconnectServer('s1', 'made-up');
        assert.equal(await idKept(), 'jf-new');
        assert.equal(await library.setSpareUrl('s1', AWAY), AWAY);
    });

    await test('own server: signed in before with an older Id kept, the Id is learned from the server that takes the session', async () => {
        const same = jellyfin('jf-new', { tokens: ['first'], albums: ALBUMS });
        const at = { [HOME]: same, [AWAY]: same };
        const { idKept, reload, library } = await device(at, { key: 'jf-old', spare: AWAY });
        assert.ok(await reload());
        assert.ok(await until(async () => (await idKept()) === 'jf-new'));
        delete at[HOME];
        assert.ok(await reload(), 'its spare still serves');
        assert.equal(library.serverBase('s1'), AWAY);
    });

    await test('own server: a spare address that did not answer when given is asked who it is when it takes over', () => quietly(async () => {
        const home = jellyfin('jf-1', { tokens: ['first'], albums: ALBUMS });
        const other = jellyfin('jf-2', { tokens: ['first'] });
        const at = { [HOME]: home };
        const { library, reload } = await device(at, { key: 'jf-1' });
        assert.equal(await library.setSpareUrl('s1', AWAY), AWAY, 'nobody there: kept');
        assert.ok(await reload());

        delete at[HOME];
        at[AWAY] = other;
        assert.deepEqual(await Promise.all([reload(), reload(), reload()]), [false, false, false]);
        assert.deepEqual(other.got, [], 'another server there: no session sent');
        assert.equal(library.serverBase('s1'), HOME);

        at[AWAY] = home;
        assert.ok(await reload(), 'its own server there: it serves');
        assert.equal(library.serverBase('s1'), AWAY);

        // Its password, typed again, goes there while it is still this server only.
        at[AWAY] = other;
        await assert.rejects(library.reconnectServer('s1', 'made-up'));
        assert.deepEqual(other.got, []);
    }));

    await test('own server: a server whose Id was never learned: its spare serves when it shows the covers known here, else not', () => quietly(async () => {
        for (const cached of [false, true]) {
            const there = jellyfin('jf-1', { tokens: ['first'], albums: ALBUMS });
            const { library, reload } = await device({ [AWAY]: there }, { spare: AWAY, cached });
            assert.equal(await reload(), cached);
            assert.equal(there.got.length > 0, cached, `session sent: ${cached}`);
        }
    }));

    await test('own server: a server never reached, given another address: the session stays behind, the sign-in opens it there', () => quietly(async () => {
        const there = jellyfin('jf-2', { tokens: ['first'], albums: ALBUMS });
        const { library, reload, idKept } = await device({ [AWAY]: there });
        await library.changeServerAddress('s1', AWAY);
        assert.equal(library.serverById('s1').url, AWAY);
        await reload();
        assert.deepEqual(there.got, [], 'no session sent');
        await library.reconnectServer('s1', 'made-up');
        assert.ok(await reload());
        assert.equal(await idKept(), 'jf-2');
        assert.deepEqual([...new Set(there.got)], ['made-up', 'jf-2-session-1']);
    }));

    await test('own server: an address that leads to another host is said on its row (Jellyfin, Emby, Plex), until it answers itself again', () => quietly(async () => {
        const make = { jellyfin: (tokens) => jellyfin('jf-1', { tokens, albums: ALBUMS }), emby: (tokens) => jellyfin('em-1', { tokens, albums: ALBUMS, emby: true }), plex };
        for (const [kind, server] of Object.entries(make)) {
            const there = server([]);
            const at = { [HOME]: leadsTo(AWAY), [AWAY]: there };
            const { library, reload } = await device(at, { kind });
            const said = [];
            library.onChange((what, d) => { if (d && d.serverId) said.push(what); });
            assert.equal(await reload(), false);
            const note = library.movedNote('s1');
            assert.ok(note.includes(AWAY), `${kind}: ${note}`);
            // Plex gives its addresses itself: there is nowhere to type one.
            assert.equal(/plex\.tv|Plex/.test(note), kind === 'plex', note);
            assert.equal(/saisir/.test(note), kind !== 'plex', note);
            assert.deepEqual([library.isAccessExpired('s1'), library.isServerDown('s1'), library.serverAnswers('s1')], [false, false, false], kind);
            assert.deepEqual(there.got, [], 'no session sent there');
            // Its sign-in page, its refusal: that host's own, not this server's.
            for (const page of [() => new Response('<html></html>'), () => json({}, 403), () => json({}, 404)]) {
                at[AWAY] = { answer: async () => page() };
                assert.equal(await reload(), false);
                assert.deepEqual([library.movedNote('s1'), library.isAccessDenied('s1')], [note, false], kind);
            }
            assert.equal(said.filter((x) => x === 'server-moved').length <= 1, true, 'said once');
            at[HOME] = server(['first']);
            assert.ok(await reload(), kind);
            assert.equal(library.movedNote('s1'), '', kind);
        }
    }));

    await test('own server: an Emby at a new address: its row stays, its session goes only to the Emby it was made for', () => quietly(async () => {
        const there = jellyfin('em-1', { tokens: ['first'], albums: ALBUMS, emby: true });
        const other = jellyfin('em-2', { albums: ALBUMS, emby: true });
        const at = { [HOME]: leadsTo(AWAY), [AWAY]: other };
        const { library, reload } = await device(at, { kind: 'emby', key: 'em-1' });
        await assert.rejects(library.changeServerAddress('s1', AWAY), /autre serveur Emby/);
        assert.deepEqual([library.serverById('s1').url, other.got], [HOME, []]);
        await assert.rejects(library.changeServerAddress('s1', 'https://nobody.example.org'), /Aucun serveur Emby/);
        at[AWAY] = there;
        await library.changeServerAddress('s1', AWAY);
        assert.ok(await reload());
        assert.deepEqual([library.serverById('s1').url, library.serverById('s1').token, library.movedNote('s1')], [AWAY, 'first', '']);

        // Its Id not known here: the session stays behind, the password opens another one there, and the Id is kept.
        const later = jellyfin('em-3', { albums: ALBUMS, emby: true });
        const { library: old, reload: again, idKept } = await device({ [HOME]: leadsTo(AWAY), [AWAY]: later }, { kind: 'emby' });
        await old.changeServerAddress('s1', AWAY);
        await again();
        assert.deepEqual([later.got, old.isAccessExpired('s1')], [[], true]);
        await old.reconnectServer('s1', 'made-up');
        assert.ok(await again());
        assert.deepEqual([...new Set(later.got)], ['made-up', 'em-3-session-1']);
        assert.equal(await idKept(), 'em-3');
    }));

    await test('own server: a new address that leads to another host is refused at once, with the same words: nothing kept, no session sent', () => quietly(async () => {
        const ELSEWHERE = 'https://other.example.org';
        for (const [kind, key] of [['jellyfin', 'jf-1'], ['emby', 'em-1']]) {
            const there = jellyfin(key, { tokens: ['first'], albums: ALBUMS, emby: kind === 'emby' });
            const at = { [HOME]: jellyfin(key, { tokens: ['first'], albums: ALBUMS, emby: kind === 'emby' }), [AWAY]: leadsTo(ELSEWHERE), [ELSEWHERE]: there };
            const { library, reload, idKept } = await device(at, { kind, key });
            // The same server, its sign-in page, nobody: what counts is that another host answers.
            for (const page of [there, { answer: async () => new Response('<html></html>') }, { answer: async () => json({}, 404) }]) {
                at[ELSEWHERE] = page;
                await assert.rejects(library.changeServerAddress('s1', AWAY), (e) => e.movedTo === ELSEWHERE && e.message === addressMoved(ELSEWHERE), kind);
                const row = library.serverById('s1');
                assert.deepEqual([row.url, row.token, await idKept(), there.got], [HOME, 'first', key, []], kind);
            }
            assert.ok(await reload());
            // On the same host (a base path, https): as before.
            at[AWAY] = { answer: async (u, init) => (u.pathname.startsWith('/media/') ? there.answer(new URL(u.pathname.slice(6) + u.search, AWAY), init) : leadsTo(AWAY + '/media').answer(u)) };
            await library.changeServerAddress('s1', AWAY);
            assert.deepEqual([library.serverById('s1').url, library.serverById('s1').token], [AWAY, 'first'], kind);
        }
    }));

    await test('own server: the address put right in Music: Video follows it, on its one row', () => quietly(async () => {
        const { db, library } = await device({ [HOME]: leadsTo(AWAY), [AWAY]: jellyfin('jf-1', { tokens: ['first'], albums: ALBUMS }) }, { key: 'jf-1' });
        const store = (rows, settings) => ({
            getSetting: async (key) => settings.get(key), setSetting: async (key, value) => { settings.set(key, value); }, delSetting: async (key) => { settings.delete(key); },
            listServers: async () => rows().map((r) => ({ ...r })),
            insertServer: async (row) => { rows().push({ ...row }); }, updateServer: async (id, fields) => { Object.assign(rows().find((r) => r.id === id), fields); }, deleteServer: async () => assert.fail('no row goes'),
        });
        const inVideo = [{ id: 's1', kind: 'jellyfin', name: 'Home', url: HOME, fallback_url: '', username: 'ann', token: 'first', user_id: 'u1', added_at: 1 }];
        const video = store(() => inVideo, new Map());
        const music = { ...store(() => assert.fail('Music’s rows are its own'), new Map()), listServers: () => db.servers.list() };
        let memo = null;
        const share = () => runSharedSync({ music, video, readMemo: () => memo, writeMemo: (m) => { memo = m; }, ctx: { now: 1 } });
        await share();
        await library.changeServerAddress('s1', AWAY);
        for (let n = 0; n < 2; n++) {
            assert.equal((await share()).ok, true);
            assert.deepEqual(inVideo.map((r) => [r.id, r.url, r.token]), [['s1', AWAY, 'first']]);
            assert.deepEqual((await db.servers.list()).map((r) => [r.id, r.url, r.token]), [['s1', AWAY, 'first']]);
        }
    }));

    await test('own server: a Plex added again takes the address that answers, on the same row', () => quietly(async () => {
        const there = plex(['second']);
        const at = { [HOME]: leadsTo(AWAY), [AWAY]: plex() };
        const { library, reload } = await device(at, { kind: 'plex', key: 'm1' });
        await reload();
        const again = (url) => library.addPlexServer({ name: 'Home', url, token: 'second', user: 'ann', machineId: 'm1' });
        await assert.rejects(again(HOME), (e) => e.movedTo === AWAY && /Plex/.test(e.message) && !/saisir/.test(e.message));
        at[AWAY] = there;
        const added = await again(AWAY);
        assert.deepEqual([added.id, added.url, added.token, library.allServers.length], ['s1', AWAY, 'second', 1]);
        assert.ok(library.albums().some((a) => a.serverId === 's1'));
        assert.equal(library.movedNote('s1'), '');
        // plex.tv did not say who it is this time: the same server all the same. Someone else: a source of its own.
        assert.equal((await library.addPlexServer({ name: 'Home', url: AWAY, token: 'second', user: '', machineId: 'm1' })).id, 's1');
        assert.equal(library.serverById('s1').username, 'ann');
        assert.notEqual((await library.addPlexServer({ name: 'Home', url: AWAY, token: 'second', user: 'bob', machineId: 'm1' })).id, 's1');
    }));

    await test('own server: the Id of a server is not learned from the host its address leads to', () => quietly(async () => {
        const { library, reload, idKept } = await device({ [HOME]: leadsTo(AWAY), [AWAY]: jellyfin('jf-other', { albums: ALBUMS }) });
        await reload();
        await library.changeServerAddress('s1', AWAY);
        assert.equal(library.serverById('s1').token, '', 'the session stays behind');
        const { reload: again, idKept: kept } = await device({ [HOME]: leadsTo(AWAY), [AWAY]: jellyfin('jf-other', { albums: ALBUMS }) });
        await again();
        await settle(30);
        assert.equal(await kept(), '');
        assert.equal(await idKept(), 'jf-other', 'the address chosen by hand: from now on that one');
    }));

    await test('redirections, through Rust: to another host without what names a session, on the same host with it; the address is not told', async () => {
        const from = 'https://media.example/library?api_key=made-up';
        for (const [to, left] of [
            ['https://elsewhere.example/x', []],
            ['http://media.example/x', []],
            ['https://media.example:8920/x', ALL],
            ['/base/library', ALL],
        ]) {
            const side = rust({ [from]: { status: 302, location: to } });
            const res = await inApp(side, (ask) => ask(from, { headers: { ...SESSION, Accept: 'application/json' } }));
            assert.equal(res.url, new URL(to, from).href, 'followed');
            assert.deepEqual(side.asked.map((r) => named(r.headers)), [ALL, left], to);
            assert.equal(side.asked[1].headers.accept, 'application/json');
            assert.equal(side.asked[1].headers.referer, undefined, `${to}: the address it comes from is not told`);
            await settle(5);
            assert.deepEqual([...side.held.values()].map((x) => x.url), [res.url], 'the first answer given back to Rust');
        }
        // http to https, then a base path; and back from another host: what it says is not this host's.
        const steps = rust({ 'http://media.example/a': { status: 301, location: 'https://media.example/a' }, 'https://media.example/a': { status: 308, location: 'https://media.example/base/a' } });
        await inApp(steps, (ask) => ask('http://media.example/a', { method: 'GET', headers: SESSION }));
        assert.deepEqual(steps.asked.map((r) => named(r.headers)), [ALL, ALL, ALL]);
        const back = rust({ 'https://media.example/a': { status: 302, location: 'https://elsewhere.example/' }, 'https://elsewhere.example/': { status: 302, location: 'https://media.example/b' } });
        await inApp(back, (ask) => ask('https://media.example/a', { headers: SESSION }));
        assert.deepEqual(back.asked.map((r) => named(r.headers)), [ALL, [], []]);
    });

    await test('redirections, through Rust: on the same host the method and the body are kept (a question after a 303), ten steps at most, any other answer as it is', async () => {
        for (const [status, method, body] of [[301, 'POST', '{"a":1}'], [302, 'POST', '{"a":1}'], [303, 'GET', ''], [307, 'POST', '{"a":1}'], [308, 'POST', '{"a":1}']]) {
            const side = rust({ 'https://media.example/a': { status, location: '/b' } });
            await inApp(side, (ask) => ask('https://media.example/a', { method: 'POST', body: '{"a":1}', headers: { ...SESSION, 'Content-Type': 'application/json' } }));
            assert.deepEqual([side.asked[1].method, side.asked[1].body, !!side.asked[1].headers['content-type']], [method, body, !!body], String(status));
        }
        for (const [status, method, then] of [[301, 'DELETE', 'DELETE'], [302, 'DELETE', 'DELETE'], [303, 'DELETE', 'GET'], [303, 'HEAD', 'HEAD']]) {
            const side = rust({ 'https://media.example/a': { status, location: '/b' } });
            await inApp(side, (ask) => ask('https://media.example/a', { method, headers: SESSION }));
            assert.deepEqual([side.asked[1].method, named(side.asked[1].headers)], [then, ALL], `${method} ${status}`);
        }
        const endless = rust({ 'https://media.example/a': { status: 302, location: '/a' } });
        assert.equal((await inApp(endless, (ask) => ask('https://media.example/a'))).status, 302);
        assert.equal(endless.asked.length, 11);
        const plain = rust({ 'https://media.example/a': { status: 304 }, 'https://media.example/b': { status: 302, location: 'file:///etc/x' } });
        assert.equal((await inApp(plain, (ask) => ask('https://media.example/a'))).status, 304);
        assert.equal((await inApp(plain, (ask) => ask('https://media.example/b'))).status, 302, 'http and https only');
    });

    await test('redirections, through Rust: what is written stays with the host asked for, and the error says the address it leads to', async () => {
        const from = 'https://media.example/Users/AuthenticateByName';
        const write = { method: 'POST', body: '{"Pw":"made-up"}', headers: { ...SESSION, 'Content-Type': 'application/json' } };
        const cases = [302, 303, 307, 308].flatMap((status) => ['https://elsewhere.example/x', 'http://media.example/x'].map((to) => [status, to]));
        for (const [status, to] of cases) {
            for (const init of [write, { method: 'POST', body: write.body }, { method: 'DELETE', headers: SESSION }]) {
                const side = rust({ [from]: { status, location: to } });
                await assert.rejects(inApp(side, (ask) => ask(from, init)), (e) => e.movedTo === new URL(to).origin && e.message.includes(e.movedTo), `${status} ${to}`);
                assert.deepEqual(side.asked.map((r) => r.url), [from], `${status} ${to}: nothing asked there`);
                await settle(5);
                assert.equal(side.held.size, 0, 'the answer given back to Rust');
            }
        }
        // The same host: http to https, another port, a base path. The method, the body and the session go along.
        for (const [first, to] of [['http://media.example/a', 'https://media.example/a'], [from, 'https://media.example:8920/x'], [from, '/base/x']]) {
            const side = rust({ [first]: { status: 307, location: to } });
            assert.ok((await inApp(side, (ask) => ask(first, write))).ok);
            assert.deepEqual([side.asked[1].url, side.asked[1].method, side.asked[1].body, named(side.asked[1].headers)], [new URL(to, first).href, 'POST', write.body, ALL]);
        }
        // Then another host: stopped at that step.
        const later = rust({ [from]: { status: 307, location: '/base/x' }, 'https://media.example/base/x': { status: 307, location: 'https://elsewhere.example/x' } });
        await assert.rejects(inApp(later, (ask) => ask(from, write)), { movedTo: 'https://elsewhere.example' });
        assert.equal(later.asked.length, 2);
        // A question there, refused for want of a session: not said of the one kept here.
        const refused = rust({ 'https://media.example/a': { status: 302, location: 'https://elsewhere.example/a' }, 'https://elsewhere.example/a': { status: 401 } });
        await assert.rejects(inApp(refused, (ask) => ask('https://media.example/a', { headers: SESSION })), { movedTo: 'https://elsewhere.example' });
        assert.equal((await inApp(refused, (ask) => ask('https://media.example/a'))).status, 401, 'nothing was left behind: the answer as it is');
    });

    await test('redirections: a password, a Quick Connect secret, a Kaolu Account stay with the server they were typed for, in Music and in Video', async () => {
        const base = 'https://media.example';
        const db = createLocalDb({ storage: memoryStorage() });
        const all = (fetchImpl) => ({
            '/Users/AuthenticateByName': [() => createJellyfin({ url: base, fetchImpl }).authenticate('ann', 'made-up'), () => signInJellyfin({ url: base, username: 'ann', password: 'made-up', fetchImpl })],
            '/emby/Users/AuthenticateByName': [() => createJellyfin({ url: base, flavor: 'emby', fetchImpl }).authenticate('ann', 'made-up')],
            '/Users/AuthenticateWithQuickConnect': [() => finishQuickConnect({ url: base, secret: 'made-up', fetchImpl }), () => quickConnectExchange({ url: base, secret: 'made-up', fetchImpl })],
            '/v1/auth/magic-link': [() => createKaonaClient({ db, baseUrl: base, fetchImpl }).requestMagicLink('ann@example.com')],
            '/v1/auth/jellyfin': [() => createVideoAccount({ db, baseUrl: base, fetchImpl }).signInWithJellyfin({ serverId: 'made-up', token: 'made-up' })],
        });
        for (const path of Object.keys(all())) {
            for (const k of all()[path].keys()) {
                const side = rust({ [base + path]: { status: 307, location: 'https://elsewhere.example' + path } });
                await assert.rejects(inApp(side, (ask) => all(ask)[path][k]()), /https:\/\/elsewhere\.example/, path);
                assert.deepEqual(side.asked.map((r) => r.url), [base + path], path);
            }
        }
    });

    await test('redirections, in the page: Plex, Emby and Video\'s requests go on with their session on the same host only', async () => {
        const got = [];
        const serve = (name, port = 0) => new Promise((ok) => {
            const s = http.createServer((q, r) => {
                const u = new URL(q.url, 'http://x');
                got.push({ at: name + u.pathname, names: named(q.headers) });
                if (u.pathname === '/moved' || u.pathname.startsWith('/moved/')) { r.writeHead(302, { location: s.to + u.pathname.slice(6) }); return r.end(); }
                r.writeHead(200, { 'content-type': 'application/json' });
                r.end('{"MediaContainer":{"machineIdentifier":"made-up"}}');
            }).listen(port, () => ok(s));
        });
        const own = await serve('own');
        const other = await serve('other');
        const ownPort = own.address().port;
        const otherPort = other.address().port;
        const { fetchImpl } = createWebPlatform(memoryStorage());
        try {
            own.to = `http://localhost:${otherPort}/x`;
            assert.ok((await fetchImpl(`http://127.0.0.1:${ownPort}/moved`, { headers: SESSION })).ok);
            await createPlex({ url: `http://127.0.0.1:${ownPort}/moved`, token: 'made-up' }).serverId();
            assert.equal(got.filter((r) => r.at.startsWith('other')).length, 2, 'followed');
            assert.deepEqual(got.filter((r) => r.at.startsWith('other')).flatMap((r) => r.names), [], 'without the session');

            got.length = 0;
            own.to = '/base';
            assert.ok((await fetchImpl(`http://127.0.0.1:${ownPort}/moved`, { headers: SESSION })).ok);
            assert.deepEqual(got.at(-1), { at: 'own/base', names: ALL }, 'the same host: with it');
            await createPlex({ url: `http://127.0.0.1:${ownPort}/moved`, token: 'made-up' }).serverId();
            assert.deepEqual(got.at(-1), { at: 'own/base/', names: ['x-plex-token'] });
        } finally { for (const s of [own, other]) { s.close(); s.closeAllConnections(); } }
    });

    await test('redirections, in the page: what is written goes on to the same host only', async () => {
        // A browser's fetch(): a redirection not followed says nothing (opaqueredirect), one followed says where it ended.
        const browser = (sites) => {
            const asked = [];
            const doFetch = async (url, init = {}) => {
                let at = String(url);
                for (;;) {
                    asked.push({ url: at, method: init.method || 'GET', body: init.body || '', names: named(Object.fromEntries(new Headers(init.headers || {}))) });
                    const to = sites[at];
                    if (!to) return { status: 200, ok: true, type: 'cors', url: at, headers: new Headers(), body: null };
                    if (init.redirect === 'manual') return { status: 0, ok: false, type: 'opaqueredirect', url: at, headers: new Headers(), body: null };
                    at = new URL(to, at).href; // a 307: the method and the body go along
                }
            };
            return { asked, ask: ownHostPageFetch(doFetch, { say: addressMoved }) };
        };
        const from = 'https://media.example/a';
        for (const init of [{ method: 'POST', body: '{"code":"made-up"}' }, { method: 'POST', body: '{"code":"made-up"}', headers: SESSION }]) {
            for (const to of ['https://elsewhere.example/a', 'http://media.example/a']) {
                const { asked, ask } = browser({ [from]: to });
                await assert.rejects(ask(from, init), (e) => e.movedTo === new URL(to).origin && e.message.includes(e.movedTo));
                assert.deepEqual(asked.filter((r) => r.url !== from).map((r) => [r.method, r.body, r.names]), [['GET', '', []]], to);
            }
            const { asked, ask } = browser({ [from]: '/base/a' });
            assert.ok((await ask(from, init)).ok);
            assert.deepEqual([asked.at(-1).url, asked.at(-1).method, asked.at(-1).body], ['https://media.example/base/a', 'POST', init.body]);
        }
        const plain = browser({});
        assert.ok((await plain.ask(from, { method: 'POST', body: 'x' })).ok);
        assert.equal(plain.asked.length, 1, 'no redirection: asked once');
    });

    await test('redirections, on the Android box: what it asks and tells its server goes through one rule, its orders\' socket nowhere else', () => {
        const text = (name) => {
            const both = ['', 'video/'].map((d) => fs.readFileSync(new URL(`../${d}src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/video/android/${name}.kt`, import.meta.url), 'utf8').replace('import fr.lucasmoreau.kaona.player.R\r\n\r\n', '').replace('import fr.lucasmoreau.kaona.player.R\n\n', ''));
            assert.equal(both[0], both[1], `${name}: one text in both projects`);
            return both[0];
        };
        const rule = text('OwnHost'); // tried by OwnHostTest.kt
        assert.match(rule, /instanceFollowRedirects = false/);
        assert.match(rule, /!sameServer\(at, next\)\) break/);
        for (const name of ['HomeResume', 'KaonaRemoteService']) {
            assert.match(text(name), /OwnHost\.ask\(/);
            assert.doesNotMatch(text(name), /openConnection/, name);
        }
        assert.match(text('KaonaRemoteService'), /\.followRedirects\(false\)\s+\.followSslRedirects\(false\)/);
    });

    await test('redirections, on the iPhone: the notifications\' requests follow the same rule, and only their own server\'s refusal ends a session', () => {
        const swift = fs.readFileSync(new URL('../src-tauri/gen/apple/Sources/kaona-app/KaonaTogether.swift', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        const rule = (/\/\/ own-host:begin[^\n]*\n([\s\S]*?)\/\/ own-host:end/.exec(swift) || [])[1] || ''; // run by check-own-host-swift.mjs, on a Mac
        const listed = (text, from) => [...text.slice(text.indexOf(from)).split(']')[0].matchAll(/['"]([\w-]+)['"]/g)].map((m) => m[1].toLowerCase());
        const here = fs.readFileSync(new URL('../player/own-host.js', import.meta.url), 'utf8');
        assert.ok(listed(here, 'const NAMES = [').length > 5);
        assert.deepEqual(listed(rule, 'static let names = ['), listed(here, 'const NAMES = ['));
        assert.match(rule, /willPerformHTTPRedirection/);
        const sessions = swift.match(/URLSession\(configuration:[^\n]*/g);
        assert.ok(sessions.length && sessions.every((s) => /delegate: OwnHost\(\)/.test(s)), 'every session follows it');
        const asked = swift.slice(swift.indexOf('private func fetch('), swift.indexOf('self.setSecret(service, nil)'));
        assert.match(asked, /if code == 401, !OwnHost\.same\(request\.url, response\?\.url\) \{\s+code = 0/);
    });
}
