// The Microsoft Store package (MSIX) of Kaolu Player: scripts/build-msix.mjs, src-tauri/msix/,
// src-tauri/src/packaging.rs and what it switches off (a-lire/store-msix-kaona-player.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as msix from './build-msix.mjs';
import storeStrings, { STORE_LANGS } from '../src/app/strings/store.js';
import { LANGS } from '../src/app/i18n.js';

// LF only: a CRLF checkout (core.autocrlf) must not make the search for a function's end find nothing.
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');

export async function msixTests(test) {
    await test('msix: Store versions keep the updater order and stay within 65535', () => {
        assert.equal(msix.msixVersion('0.2.54-25'), '0.2.54025.0');
        assert.equal(msix.msixVersion('0.2.54'), '0.2.54999.0');
        assert.equal(msix.msixVersion('0.2.55-1'), '0.2.55001.0');
        const order = ['0.2.53-63', '0.2.54-25', '0.2.54', '0.2.55-1'].map(msix.msixVersion)
            .map((v) => v.split('.').map(Number));
        for (let i = 1; i < order.length; i++) assert.ok(order[i][2] > order[i - 1][2], `ordre ${i}`);
        assert.throws(() => msix.msixVersion('0.2.66'));
        assert.throws(() => msix.msixVersion('0.2.54-999'));
        assert.throws(() => msix.msixVersion('0.2.54-beta'));
    });

    await test('msix: identity, 15 languages with English first, protocol and file types', () => {
        assert.ok(msix.validIdentityName('Kaonaya.KaonaPlayer') && !msix.validIdentityName('Kaolu Player'));
        const langs = msix.manifestLanguages(read('src', 'app', 'i18n.js'));
        assert.equal(langs.length, LANGS.length);
        assert.equal(langs.length, 15);
        assert.equal(langs[0], 'en-US', 'langue par défaut du paquet : anglais');
        const win = JSON.parse(read('src-tauri', 'tauri.player.windows.conf.json'));
        const fta = msix.fileTypeAssociations(win.bundle.fileAssociations);
        for (const ext of ['mp3', 'flac', 'm4a', 'opus', 'wma']) assert.ok(fta.includes(`<uap:FileType>.${ext}</uap:FileType>`), `.${ext}`);
        const proto = msix.protocols(win.plugins['deep-link'].desktop.schemes);
        for (const s of ['kaoluplayer', 'kaoplayer', 'kaona']) assert.ok(proto.includes(`<uap:Protocol Name="${s}">`), s);
        const template = read('src-tauri', 'msix', 'AppxManifest.xml');
        assert.throws(() => msix.renderManifest(template, {}));
        const rendered = msix.renderManifest(template, {
            IDENTITY_NAME: 'Kaonaya.KaonaPlayer', PUBLISHER: 'CN=Kaonaya', PUBLISHER_DISPLAY_NAME: 'Kaonaya', VERSION: '0.2.54025.0',
            EXECUTABLE: 'kaolu-player.exe', DESCRIPTION: 'x', RESOURCES: '', PROTOCOLS: proto, FILE_TYPE_ASSOCIATIONS: fta,
        });
        assert.ok(!rendered.includes('{{'));
        assert.ok(rendered.includes('EntryPoint="Windows.FullTrustApplication"') && rendered.includes('<rescap:Capability Name="runFullTrust" />'));
        assert.ok(rendered.includes('<PublisherDisplayName>Kaonaya</PublisherDisplayName>') && rendered.includes('<DisplayName>Kaolu Player</DisplayName>'));
        for (const logo of rendered.matchAll(/="Assets\\([A-Za-z0-9]+)\.png"/g)) {
            assert.ok(fs.existsSync(path.join('src-tauri', 'msix', 'Assets', `${logo[1]}.scale-100.png`)), `asset MSIX ${logo[1]}`);
        }
        assert.deepEqual(msix.REQUIRED_LIB.slice(0, 3), ['libmpv-2.dll', 'mkvmerge.exe', 'mediainfo.exe']);
    });

    await test('msix: the default identity is the one of Partner Center, only runFullTrust, no startup task', () => {
        assert.deepEqual({ ...msix.STORE_IDENTITY }, {
            name: 'Kaonaya.KaonaPlayer', publisher: 'CN=66243D6D-413D-43A7-BA04-C135E4E99682', publisherDisplayName: 'Kaonaya',
        });
        const template = read('src-tauri', 'msix', 'AppxManifest.xml');
        assert.deepEqual(template.match(/<(?:rescap:)?Capability(?=[\s/>])[^>]*>/g), ['<rescap:Capability Name="runFullTrust" />'], 'runFullTrust seule');
        assert.ok(!/StartupTask|windows\.startupTask/i.test(template), 'aucune tâche de démarrage');
        const build = read('scripts', 'build-msix.mjs');
        assert.ok(build.includes('STORE_IDENTITY.name') && build.includes('STORE_IDENTITY.publisher'), 'identité du Store par défaut');
        assert.ok(!/\|\| 'CN=Kaonaya'/.test(build), "plus d'identité de test par défaut");
    });

    await test('msix: the updater refuses before kaona-api, autostart is off, Réglages says « Microsoft Store »', () => {
        const pkg = read('src-tauri', 'src', 'packaging.rs');
        assert.ok(pkg.includes('fn GetCurrentPackageFullName(') && pkg.includes('ERROR_INSUFFICIENT_BUFFER: i32 = 122'));
        const upd = read('src-tauri', 'src', 'update.rs');
        for (const fn of ['pub async fn update_check<', 'pub async fn update_install<']) {
            const body = upd.slice(upd.indexOf(fn));
            const guard = body.indexOf('crate::packaging::guard_updater()?;');
            assert.ok(guard !== -1, `${fn} : garde MSIX`);
            for (const net of ['app.updater()', 'install(&app)']) {
                const at = body.indexOf(net);
                if (at !== -1 && at < body.indexOf('\n}\n')) assert.ok(guard < at, `${fn} : garde avant ${net}`);
            }
        }
        const startup = read('src-tauri', 'src', 'startup.rs');
        assert.match(startup, /fn autostart_get\(\)[^{]*\{\s*\/\/[^\n]*\n\s*if crate::packaging::is_msix_packaged\(\) \{\s*return Ok\(None\);/);
        assert.match(startup, /fn autostart_set\(enabled: bool\)[^{]*\{\s*if crate::packaging::is_msix_packaged\(\) \{\s*return Err/);
        for (const fn of ['pub async fn update_check<', 'pub async fn update_install<']) {
            const body = upd.slice(upd.indexOf(fn));
            assert.ok(body.indexOf('\n}\n') !== -1, `${fn} : fin de fonction trouvée`);
        }
        const video = read('src-tauri', 'src', 'video.rs');
        assert.match(video, /fn lg_watch_configure\([^)]*\)[^{]*\{[\s\S]*?if crate::packaging::is_msix_packaged\(\) \{[\s\S]*?veille::configure/, 'MSIX : pas de clé Run pour le veilleur');
        assert.ok(video.includes('app.config().identifier != PLAYER_ID || crate::packaging::is_msix_packaged()'), 'MSIX : le veilleur n’est pas repris au démarrage');
        assert.ok(read('src-tauri', 'src', 'platform.rs').includes('distribution: crate::packaging::distribution_channel(),'));
        assert.ok(read('src-tauri', 'src', 'lib.rs').includes('\nmod packaging;'));
        const host = read('src', 'hosts', 'host-tauri.js');
        assert.ok(host.includes("distribution: info.distribution === 'msix' ? 'msix' : 'direct',"));
        assert.ok(host.includes("get canUpdate() { return info.distribution !== 'msix' &&"));
        assert.ok(video.includes('"distribution": crate::packaging::distribution_channel(),'), 'MSIX : la page Vidéo connaît le canal');
        assert.ok(read('video', 'src', 'hosts', 'host-tauri.js').includes("canUpdate: !isMobile && info.distribution !== 'msix',"), 'MSIX : pas de bouton de mise à jour dans l’onglet Vidéo');
        const views = read('src', 'app', 'views.js');
        assert.ok(views.includes("platform.distribution === 'msix' ? await storeUpdatesSection(arguments[0])"));
        assert.ok(views.includes("t('store.updates')"));
    });

    await test('msix: « Updated by the Microsoft Store » in the 15 languages', () => {
        assert.deepEqual(storeStrings['store.updates'], ['Mis à jour par le Microsoft Store', 'Updated by the Microsoft Store']);
        for (const lang of LANGS.filter((l) => l !== 'fr' && l !== 'en')) {
            assert.ok(STORE_LANGS[lang] && /Microsoft Store/.test(STORE_LANGS[lang]['store.updates']), lang);
        }
        assert.equal(Object.keys(STORE_LANGS).length + 2, LANGS.length);
    });
}
