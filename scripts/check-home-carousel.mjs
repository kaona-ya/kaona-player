// « Pour toi » as Home's cards on a phone (src/app/home-carousel.js): the
// covers of a mix's songs, and the Play pill's colour (src/app/tint.js).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';

export async function homeCarouselTests(test) {
    const { coversOf } = await import('../src/app/home-carousel.js');
    const { tintOfPixels } = await import('../src/app/tint.js');

    await test('home cards: a mix wears four covers of its songs at most, each once, songs without one skipped', () => {
        const tracks = { a: { cover: 'https://c/1' }, b: { cover: 'https://c/1' }, c: { cover: '' }, d: { cover: 'https://c/2' }, e: { cover: 'https://c/3' }, f: { cover: 'https://c/4' }, g: { cover: 'https://c/5' } };
        const library = { getTrackSync: (id) => tracks[id] || null, playerTrackSync: (id) => (id === 'sc:1' ? { cover: 'https://sc/1' } : null) };
        assert.deepEqual(coversOf(library, ['a', 'b', 'c', 'sc:1', 'd', 'e', 'f', 'g']), ['https://c/1', 'https://sc/1', 'https://c/2', 'https://c/3']);
        assert.deepEqual(coversOf(library, [{ cover: 'https://x/1' }, null, { cover: 'https://x/1' }]), ['https://x/1'], 'tracks given as they are (Nouveautés, the forgotten classics)');
        assert.deepEqual(coversOf(library, []), []);
    });

    await test('covers shown big ask the big picture: Spotify 64 px → 640, Last.fm 174s → 770, YouTube 120 → 480', async () => {
        const { thumb } = await import('../src/app/dom.js');
        assert.equal(thumb('https://i.scdn.co/image/ab67616d00004851abcdef', 900), 'https://i.scdn.co/image/ab67616d0000b273abcdef');
        assert.equal(thumb('https://i.scdn.co/image/ab67616d0000b273abcdef', 40), 'https://i.scdn.co/image/ab67616d00001e02abcdef', 'a 40 px row (80 px on a retina screen): the 300 px one');
        assert.equal(thumb('https://lastfm.freetls.fastly.net/i/u/174s/x.png', 900), 'https://lastfm.freetls.fastly.net/i/u/770x0/x.png');
        assert.equal(thumb('https://i.ytimg.com/vi/abc/default.jpg', 900), 'https://i.ytimg.com/vi/abc/hqdefault.jpg');
        assert.equal(thumb('https://nas/Items/1/Images/Primary?maxWidth=300&quality=90', 900), 'https://nas/Items/1/Images/Primary?maxWidth=900&quality=90');
    });

    await test('Mix du jour: the songs of the last days’ mixes after the new ones, the disliked artists out unless too few stay', async () => {
        const { freshOrder } = await import('../src/app/radio.js');
        const ids = Array.from({ length: 20 }, (_, i) => 's' + i);
        const shown = new Set(['s0', 's1', 's2']);
        const out = freshOrder(ids, { shown, disliked: (id) => id === 's5' });
        assert.deepEqual(out.slice(0, 3), ['s3', 's4', 's6'], 'fresh first, the disliked one gone');
        assert.deepEqual(out.slice(-3), ['s0', 's1', 's2'], 'yesterday’s at the end');
        assert.equal(out.length, 19);
        const few = freshOrder(['a', 'b', 'c'], { disliked: () => true, min: 15 });
        assert.deepEqual(few, ['a', 'b', 'c'], 'nothing left otherwise: kept');
    });

    await test('home cards: the Play pill takes the cover’s main hue, bright enough for black text; a grey cover gives none', () => {
        const px = (r, g, b, n) => Array.from({ length: n }, () => [r, g, b, 255]).flat();
        const red = tintOfPixels(new Uint8ClampedArray([...px(200, 30, 40, 200), ...px(20, 20, 20, 100)]));
        assert.ok(red && (red.h < 15 || red.h > 345), 'red');
        assert.equal(red.l, 0.72);
        assert.ok(red.s >= 0.45 && red.s <= 0.75);
        assert.equal(tintOfPixels(new Uint8ClampedArray(px(128, 128, 128, 300))), null);
    });

    await test('home cards: the same list starts at another song each day (another picture), nothing lost', async () => {
        const { dayOrder } = await import('../src/app/home-carousel.js');
        const l = ['a', 'b', 'c', 'd', 'e'];
        assert.deepEqual(dayOrder(l, 0), l);
        assert.deepEqual(dayOrder(l, 1), ['b', 'c', 'd', 'e', 'a']);
        assert.deepEqual(dayOrder(l, 7), ['c', 'd', 'e', 'a', 'b']);
        assert.notEqual(dayOrder(l, 20404)[0], dayOrder(l, 20405)[0], 'two days in a row: not the same first cover');
        assert.deepEqual([...dayOrder(l, 20405)].sort(), l);
        assert.deepEqual(dayOrder(['x'], 3), ['x']);
        assert.deepEqual(dayOrder(null, 3), []);
        assert.equal(dayOrder(l).length, 5, 'today by default');
    });

    await test('home cards: as wide as the screen, a cover has to be sharp (480 px at least), else the largest there is', async () => {
        const { keepSharp, SHARP_PX, HERO_PX } = await import('../src/app/home-carousel.js');
        assert.equal(SHARP_PX, 480);
        assert.ok(HERO_PX >= 1000, 'the large picture is asked');
        assert.deepEqual(keepSharp([{ url: 'a', w: 300 }, { url: 'b', w: 500 }, { url: 'c', w: 640 }]), ['b', 'c']);
        assert.deepEqual(keepSharp([{ url: 'a', w: 300 }, { url: 'b', w: 120 }, { url: 'c', w: 0 }]), ['a']);
        assert.deepEqual(keepSharp([{ url: 'c', w: 0 }]), []);
    });

    // Lucas, 12 nov.: the carousel as wide as the screen from its top (as Kaona
    // Video's), the chips under it, « Réglages » as a tab in place of the orb,
    // and the cards' pictures loaded again when the mixes of the day are made.
    await test('phone Home: the carousel from the top of the screen, no bar over it, the chips under it, a « Réglages » tab, the covers loaded again', async () => {
        const fs = await import('node:fs');
        const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
        const [app, views, carousel, css] = [read('src/app/app.js'), read('src/app/views.js'), read('src/app/home-carousel.js'), read('src/mobile.css')];
        assert.match(carousel, /class: 'hero-cards is-hero'/);
        assert.match(css, /\.hero-card \{[^}]*flex: 0 0 100%;/, 'a card is the screen wide');
        assert.doesNotMatch(css, /\.hero-cards__track \{[^}]*padding: 26px 36px/, 'no gap beside the first card');
        assert.match(css, /\.kaona__top\.is-bare ~ \.kaona__main \{ padding-top: 0;/, 'the page starts at the top of the screen');
        assert.match(css, /\.kaona__tabs \{ grid-template-columns: repeat\(5,/);
        assert.match(views, /carousel \? homeKindChips\('', go\) : null/, 'the chips under the carousel');
        assert.match(views, /export function refreshMixCovers\(\) \{[^}]*refreshHomeCarousel\(\);/s, 'the mixes made: the cards load their covers again');
        assert.match(app, /\['settings', t\('common\.settings'\), '\/settings'\]/, 'the fifth tab');
        assert.match(app, /settings: '\/settings' \}/, 'a tab root');
        assert.match(app, /platform\.mobile \? \[\] : \[h\('button', \{ class: 'orb-btn'/, 'no orb on a phone');
        assert.match(app, /topbar\.append\(\.\.\.\[platform\.mobile && appSwitch && appSwitch\.control\(\)\]/, '« Musique | Vidéo » in the bare bar, on a phone');
        // His avatar at the left of that line, to his profile (Lucas, 21 nov.), and nothing else in the bar.
        // Signed out, a round with a person in it to the same profile page and its « Se connecter » (24 nov.).
        assert.match(app, /const av = profileAvatar\(\) \|\| signedOutAvatar\(\);\s*if \(av\) topbar\.append\(av\);\s*return;/, 'the avatar, then nothing more');
        // An empty library: the same bare bar, no chips under the pill (Lucas, 24 nov.), and no carousel outline.
        assert.match(views, /export function homeIsEmpty\(\{ platform, library \}, kind = ''\)/);
        assert.match(app, /const bare = isRoot && head === 'home' && \(heroTop\(\) \|\| emptyHome\);/);
        assert.match(app, /classList\.contains\('is-bare'\) && !topbar\.classList\.contains\('is-empty-home'\)/);
        assert.match(css, /\.top-avatar \{[^}]*top: calc\(6px \+ var\(--k-sa-top/, 'at the height of the shell’s pill');
    });
}
