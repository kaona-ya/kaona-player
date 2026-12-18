// The button that shows the playlists' side bar (src/app/playlists-sidebar.js, 28 Nov. 2026): its name in the
// 15 languages, the showcase's ?plpanel=open, its look in theme.css (no inline style), hidden where the bar is.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { showcaseWantsBar, startPinned } from '../src/app/playlists-sidebar.js';

const LANGS = ['ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh'];

export async function plpanelTabTests(test) {
    await test('playlists bar: ?plpanel=open asks for the bar out, nothing else does', () => {
        assert.equal(showcaseWantsBar('?plpanel=open'), true);
        assert.equal(showcaseWantsBar('?embed=lucasmoreau&plpanel=open'), true);
        assert.equal(showcaseWantsBar('?plpanel=1'), false);
        assert.equal(showcaseWantsBar(''), false);
        assert.equal(showcaseWantsBar(undefined), false);
        assert.equal(showcaseWantsBar('&plpanel=open'), true, 'from the shell around the page');
    });
    await test('playlists bar: the showcase wins until the visitor chose by a click, a start writes nothing', () => {
        assert.equal(startPinned(null, false, true), true, 'first visit');
        assert.equal(startPinned('0', false, true), true, 'a "0" written by an older start is not a choice');
        assert.equal(startPinned('0', true, true), false, 'closed by a click: stays closed');
        assert.equal(startPinned('1', true, false), true);
        assert.equal(startPinned('0', false, false), false);
        assert.equal(startPinned(null, false, false), false);
        const js = fs.readFileSync('src/app/playlists-sidebar.js', 'utf8');
        assert.match(js, /setPinned\(startPinned\([^)]*\)[^;]*\{ keep: false \}\);/, 'the start keeps nothing');
    });
    await test('playlists bar: the show button named in the 15 languages, its look in the CSS only', async () => {
        const fr = fs.readFileSync('src/app/strings/views.js', 'utf8');
        assert.match(fr, /'plpanel\.show': \['[^']+', '[^']+'\]/, 'fr and en');
        for (const lang of LANGS) {
            const s = fs.readFileSync(`src/app/strings/${lang}.js`, 'utf8');
            assert.match(s, /["']plpanel\.show["']: ["'][^"']+["']/, `${lang} for plpanel.show`);
            assert.doesNotMatch(s, /["']plpanel\.empty["']: ["']No playlist yet\.["']/, `${lang} plpanel.empty translated`);
        }
        const js = fs.readFileSync('src/app/playlists-sidebar.js', 'utf8');
        const tabCall = js.slice(js.indexOf("tab = h('button'"), js.indexOf("tab.addEventListener"));
        assert.ok(tabCall.includes("'aria-label': t('plpanel.show')") && tabCall.includes("'aria-expanded'") && tabCall.includes("'aria-controls'"), 'named, expanded, controls');
        assert.doesNotMatch(tabCall, /style:/, 'no inline style');
        const css = fs.readFileSync('src/theme.css', 'utf8');
        assert.match(css, /\.plpanel-tab \{[^}]*top: calc\(50% - 36px\);[^}]*width: 22px; height: 72px;/, '22 x 72 px, in the middle of the height (never over a page title)');
        assert.match(css, /max-width: 860px\) \{ html:not\(\.plpanel-showcase\) \.plpanel, html:not\(\.plpanel-showcase\) \.plpanel-edge, html:not\(\.plpanel-showcase\) \.plpanel-tab \{ display: none; \}/, 'not on a phone, except in the showcase');
        assert.doesNotMatch(css, /max-width: 860px\) \{ \.plpanel, /, 'the showcase is not hidden under 860 px (hand-over note 32)');
        assert.match(js, /classList\.toggle\('plpanel-showcase', showcase\)/, 'the showcase marks <html>');
        assert.match(fs.readFileSync('src/app/settings-layout.css', 'utf8'), /is-settings-route \.plpanel-tab/, 'not in the settings');
    });
}
