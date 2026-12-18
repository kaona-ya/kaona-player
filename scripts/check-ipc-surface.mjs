// What a page from elsewhere and another app may reach. Run by scripts/check.mjs.
//
// The child web view of MyDiscover (embed.rs, the configured site) is a remote origin. Tauri 2.12 checks
// the ACL for every command a remote origin sends (webview/mod.rs: `plugin_command.is_some() ||
// has_app_acl_manifest || !is_local`), and a capability only covers a remote URL when it says `remote`: none of
// Kaona's does, so that page reaches no command (update_install included). This test keeps it so.

import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

export async function ipcSurfaceTests(test) {
    await test('IPC : aucune capacité n’ouvre de commande à une page distante (MyDiscover)', () => {
        const dirs = ['src-tauri/capabilities', 'video/src-tauri/capabilities'];
        let seen = 0;
        for (const d of dirs) {
            for (const f of fs.readdirSync(new URL('../' + d, import.meta.url))) {
                if (!f.endsWith('.json')) continue;
                const cap = JSON.parse(read(d + '/' + f));
                assert.equal(cap.remote, undefined, `${d}/${f} : « remote » ouvrirait les commandes à une page en ligne`);
                seen++;
            }
        }
        assert.ok(seen >= 4);
        assert.doesNotMatch(read('src-tauri/tauri.conf.json'), /"remote"\s*:/);
        // The embedded page is an external URL, only on the configured site (none configured: nothing is accepted).
        const embed = read('src-tauri/src/embed.rs');
        assert.match(embed, /WebviewUrl::External\(parsed\)/);
        assert.match(embed, /is_page_address\(&parsed, &site_hosts\(\)\)/);
        assert.match(embed, /u\.scheme\(\) == "https" && site\.first\(\)\.is_some_and\(\|first\| u\.host_str\(\) == Some\(\*first\)\)/);
        assert.match(embed, /option_env!\("KAONA_EMBED_HOSTS"\)/, 'the hosts come from the build, none in the code');
    });

    await test('Android : le FileProvider ne prête que le cache et les fichiers propres de l’app, Player et Video', () => {
        for (const p of ['src-tauri/gen/android/app/src/main/res/xml/file_paths.xml', 'video/src-tauri/gen/android/app/src/main/res/xml/file_paths.xml']) {
            const xml = read(p).replace(/<!--[\s\S]*?-->/g, '');
            assert.doesNotMatch(xml, /<external-path\b/, p + ' : tout le stockage partagé');
            assert.doesNotMatch(xml, /<root-path\b|<files-path\b[^>]*path="\.\."/, p);
            assert.match(xml, /<external-files-path name="my_images" path="\." \/>/, p);
            assert.match(xml, /<cache-path name="my_cache_images" path="\." \/>/, p);
        }
    });
}
