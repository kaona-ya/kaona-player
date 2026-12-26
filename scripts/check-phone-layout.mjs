// The page layout at a phone's size and a desktop's, in a real browser: what
// scripts/check.mjs cannot see, since it never opens the interface. Kaona
// 0.2.19 went out with the phone's drawer back in the grid and a page 75 px
// wide (a Living Cover rule at the end of theme.css, fixed by 0681244).
//
//   node scripts/check-phone-layout.mjs [--chrome <path>] [--shots <folder>]
//   npm run check:layout
//
// Kaona Music in demo mode (no kaona-api) in a headless Chrome or Edge
// (layout-browser.mjs: nothing leaves the machine). At 375 × 812 then 1024 × 768, in each
// theme of themes.js (document.documentElement.dataset.theme), with each look
// (LOOKS, document.documentElement.dataset.look; Uppwind also without its rail):
//   phone    .kaona has one column the width of the screen, .kaona__side is
//            fixed (and out of sight while closed), .kaona__main is as wide
//            as the screen;
//   desktop  the sidebar and the content side by side.
// Then the foot of an iPhone with a notch (414 × 896), under the native tab bar of Kaona Player (IPHONE, footProblems):
//   one player bar, above the tab bar whatever height that one reported, with a local song, a Spotify song (its logo
//   makes the bar taller) and another device's, for an ordinary account (data-sp-strict) and the administrator's;
//   the notices float above the player bar; « en cours » opens without an exception.
// Then what lies over what: a notice stays above the « Écouter ensemble » band (iPhone and Android) and in front of the
//   « en cours » screen; on a wide iPad the player bar and a notice end above the native tab bar.
// release-all.mjs runs it before the version is bumped. No browser found: it
// says so and fails (CHROME_PATH or --chrome give one).

import fs from 'node:fs';
import path from 'node:path';
import { THEMES, LOOKS } from '../src/app/themes.js';
import { openLayoutBrowser, option, sleep } from './layout-browser.mjs';

const PHONE = { width: 375, height: 812, mobile: true };
const DESKTOP = { width: 1024, height: 768, mobile: false };
// The notch's safe area at the bottom, and the native tab bar over it (49 + 34).
const IPHONE = { width: 414, height: 896, safeBottom: 34, tabs: 83 };
// The « now playing » screen: a small phone, one with a notch, the largest (where a long notice has the room too).
const NOW_PLAYING = [{ width: 375, height: 667, top: 20, long: false }, { width: 390, height: 844, top: 47, long: false }, { width: 440, height: 956, top: 62, long: true }];
const IPAD = { width: 1180, height: 820, safeBottom: 20, tabs: 70 };

// What the page measures, once per theme.
const MEASURE = `(() => {
    const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), width: Math.round(b.width), position: getComputedStyle(el).position };
    };
    const k = document.querySelector('.kaona');
    return {
        theme: document.documentElement.dataset.theme,
        look: document.documentElement.dataset.look,
        folded: document.documentElement.classList.contains('lk-folded'),
        screen: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        columns: k ? getComputedStyle(k).gridTemplateColumns.split(' ').filter(Boolean) : [],
        kaona: box('.kaona'), side: box('.kaona__side'), main: box('.kaona__main'),
    };
})()`;

const near = (a, b) => Math.abs(a - b) <= 1;

function phoneProblems(m) {
    const p = [];
    if (!m.kaona || !m.side || !m.main) return ['.kaona, .kaona__side ou .kaona__main absent'];
    if (m.columns.length !== 1 || !near(parseFloat(m.columns[0]), m.screen)) p.push(`.kaona a ${m.columns.length} colonne(s) (${m.columns.join(' ')}), attendu une seule de ${m.screen}px`);
    if (!near(m.kaona.width, m.screen)) p.push(`.kaona fait ${m.kaona.width}px de large sur ${m.screen}px`);
    if (m.side.position !== 'fixed') p.push(`.kaona__side est en position: ${m.side.position}, attendu fixed (le tiroir)`);
    else if (m.side.right > 0) p.push(`le tiroir fermé est visible (bord droit à ${m.side.right}px)`);
    if (!near(m.main.left, 0) || !near(m.main.width, m.screen)) p.push(`.kaona__main va de ${m.main.left} à ${m.main.right}px, attendu 0 à ${m.screen}px`);
    if (m.scrollWidth > m.screen + 1) p.push(`la page défile de côté (${m.scrollWidth}px pour ${m.screen}px)`);
    return p;
}

function desktopProblems(m) {
    const p = [];
    if (!m.kaona || !m.side || !m.main) return ['.kaona, .kaona__side ou .kaona__main absent'];
    if (m.columns.length !== 2) p.push(`.kaona a ${m.columns.length} colonne(s) (${m.columns.join(' ')}), attendu 2 (barre latérale, contenu)`);
    if (m.side.position === 'fixed') p.push('.kaona__side est en position: fixed (le tiroir du téléphone) sur grand écran');
    // Kaona's sidebar touches the window's edge; Uppwind's is a card floating 10 px away from it (look-uppwind.css),
    // folded into a pill of icons (its rail) until it is opened.
    const sideLeft = m.look === 'uppwind' ? m.side.left >= 0 && m.side.left <= 16 : near(m.side.left, 0);
    const sideWide = m.folded ? m.side.width >= 44 && m.side.width <= 72 : m.side.width >= 120;
    if (!sideLeft || !sideWide) p.push(`la barre latérale va de ${m.side.left} à ${m.side.right}px${m.folded ? ' (repliée)' : ''}`);
    if (m.main.left < m.side.right - 1 || !near(m.main.right, m.screen) || m.main.width < m.screen / 2) p.push(`le contenu va de ${m.main.left} à ${m.main.right}px, la barre latérale finit à ${m.side.right}px`);
    if (m.side.top >= m.main.bottom || m.main.top >= m.side.bottom) p.push('la barre latérale et le contenu ne sont pas côte à côte');
    if (m.scrollWidth > m.screen + 1) p.push(`la page défile de côté (${m.scrollWidth}px pour ${m.screen}px)`);
    return p;
}

// The foot of the iPhone's page: `kind` local, spotify or remote; `reported` the tab bar's height as the page knows it.
const footMeasure = ({ kind, strict, reported }) => `(async () => {
    const root = document.documentElement, bar = document.getElementById('player-bar'), p = window.kaona.player;
    const kind = ${JSON.stringify(kind)};
    root.classList.add('has-native-tabbar');
    root.toggleAttribute('data-sp-strict', ${strict});
    root.style.setProperty('--k-sa-bottom', '${IPHONE.safeBottom}px');
    root.style.setProperty('--native-tabbar-h', '${reported}px');
    document.querySelector('.kaona').classList.remove('is-player-idle');
    const real = window.__footState || (window.__footState = p.state.bind(p));
    const track = { id: 'foot:' + kind, title: 'Un titre inventé assez long pour la barre', artist: 'Artiste inventé', duration: 200, ...(kind === 'spotify' ? { service: 'spotify', subId: 'a'.repeat(22) } : {}) };
    p.state = () => ({ ...real(), track: track.id, trackData: track });
    bar.querySelector('.mu-np__t').textContent = track.title;
    bar.querySelector('.mu-np__a').textContent = track.artist;
    for (const el of document.querySelectorAll('.toast, .k-together')) el.remove();
    for (const cls of ['toast', 'k-together']) { const el = document.createElement('div'); el.className = cls; el.textContent = 'Avis'; document.body.append(el); }
    let remote = bar.querySelector('.k-remote');
    if (!remote) { remote = document.createElement('div'); remote.className = 'k-remote'; remote.textContent = 'Titre distant'; bar.append(remote); }
    remote.hidden = kind !== 'remote';
    bar.classList.toggle('has-remote', kind === 'remote');
    await new Promise((r) => setTimeout(r, 60));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return b.width && b.height ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } : null; };
    return {
        bars: [...document.querySelectorAll('.kaona__bar, .kaona__tabs')].filter(box).length,
        bar: box(bar), logo: box(bar.querySelector('.bar-credit svg')), art: box(bar.querySelector('.mu-np__art')), play: box(bar.querySelector('.mu-play')),
        remote: box(remote), remoteFill: getComputedStyle(remote).backgroundColor,
        toast: box(document.querySelector('.toast')), together: box(document.querySelector('.k-together')),
        padding: parseFloat(getComputedStyle(document.querySelector('.kaona__main')).paddingBottom),
    };
})()`;

function footProblems(m, { kind }) {
    const p = [];
    const tabsTop = IPHONE.height - IPHONE.tabs;
    if (m.bars !== 1 || !m.bar) return [`${m.bars} barres visibles en bas de la page, attendu la seule barre de lecture`];
    if (m.bar.bottom > tabsTop) p.push(`la barre de lecture descend à ${Math.round(m.bar.bottom)}px, la barre d'onglets commence à ${tabsTop}px`);
    if (kind === 'spotify') {
        if (!m.logo) p.push('le logo Spotify manque dans la barre de lecture');
        else {
            if (m.logo.width < 70) p.push(`le logo Spotify fait ${m.logo.width}px de large, 70 au moins`);
            if (m.logo.top < m.bar.top || m.logo.bottom > m.bar.bottom) p.push('le logo Spotify sort de la barre de lecture');
            if (m.logo.left < m.art.right || m.logo.right > m.play.left) p.push('le logo Spotify touche la pochette ou un bouton');
        }
    } else if (m.logo) p.push('un logo Spotify pour un titre qui ne vient pas de Spotify');
    if (kind === 'remote') {
        if (!m.remote || !near(m.remote.top, m.bar.top) || !near(m.remote.bottom, m.bar.bottom)) p.push("la barre de l'autre appareil ne couvre pas celle d'ici");
        if (/^rgba|transparent/.test(m.remoteFill)) p.push(`la barre d'ici se voit à travers celle de l'autre appareil (${m.remoteFill})`);
    }
    for (const [name, b] of [['un avis', m.toast], ['le bandeau « Écouter ensemble »', m.together]]) {
        if (!b || b.bottom > m.bar.top - 14) p.push(`${name} est à moins de 14px de la barre de lecture (${b && Math.round(b.bottom)}px, elle commence à ${Math.round(m.bar.top)}px)`);
    }
    if (m.padding < IPHONE.height - m.bar.top) p.push(`la fin de la page reste sous la barre de lecture (${m.padding}px de marge)`);
    return p;
}

// The « now playing » screen as a card (the look whose cover has an edge), its progress shown, and two notices over it.
const nowPlaying = (top, long) => `(async () => {
    document.documentElement.style.setProperty('--k-sa-top', '${top}px');
    window.kaona.player.openFullscreen();
    await new Promise((r) => setTimeout(r, 700));
    const el = document.querySelector('.mp-npfs'), box = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; };
    el.classList.remove('np-full', 'np-glow', 'np-clear');
    // (the player hides its progress again at each beat while nothing plays)
    if (!document.getElementById('essai-prog')) { const s = document.createElement('style'); s.id = 'essai-prog'; s.textContent = '.npfs__prog { display: block !important; }'; document.head.append(s); }
    await new Promise((r) => requestAnimationFrame(r));
    el.querySelector('.npfs__seek').value = 0;
    const notices = {};
    for (const [name, text] of [['court', '« Un titre inventé » lu depuis Jellyfin'], ...(${long} ? [['long', '« Un titre inventé vraiment très long » n’est plus sur ce serveur : lu depuis une autre source']] : [])]) {
        document.querySelectorAll('.toast').forEach((e) => e.remove());
        const t = document.createElement('div');
        t.className = 'toast';
        t.textContent = text;
        document.body.append(t);
        notices[name] = box(t);
    }
    return { notices, art: box(el.querySelector('.npfs__art')), bar: box(el.querySelector('.npfs__bar')), seek: box(el.querySelector('.npfs__seek')) };
})()`;

/** What `selector` draws between two parts of its width: the largest gap (0-255) between the page with it and without. */
async function drawn({ cmd, evaluate }, selector, { from, to }) {
    const el = `document.querySelector(${JSON.stringify(selector)})`;
    const b = await evaluate(`(() => { const b = ${el}.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; })()`);
    const clip = { x: Math.round(b.x + b.width * from), y: Math.round(b.y), width: Math.round(b.width * (to - from)), height: Math.round(b.height), scale: 1 };
    const shot = async (shown) => {
        await evaluate(`(() => {
            let s = document.getElementById('essai-fige');
            if (!s) { s = document.createElement('style'); s.id = 'essai-fige'; document.head.append(s); }
            s.textContent = '.npbg, .npfs__cv { visibility: hidden !important; } .mp-npfs { background: #222 !important; }' + (${shown} ? '' : ${JSON.stringify(`${selector} { visibility: hidden !important; }`)});
            return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        })()`);
        return (await cmd('Page.captureScreenshot', { format: 'png', clip })).data;
    };
    const pair = [await shot(true), await shot(false)];
    return evaluate(`(async () => {
        document.getElementById('essai-fige').remove();
        const px = [];
        for (const data of ${JSON.stringify(pair)}) {
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d');
            g.drawImage(img, 0, 0);
            px.push(g.getImageData(0, 0, img.width, img.height).data);
        }
        let gap = 0;
        for (let i = 0; i < px[0].length; i++) gap = Math.max(gap, Math.abs(px[0][i] - px[1][i]));
        return gap;
    })()`);
}

async function main() {
    const shots = option('--shots');
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const page = await openLayoutBrowser({ name: 'kaona-layout-chrome' });
    if (!page) {
        console.log('✗ aucun navigateur (Chrome, Chromium ou Edge) : mise en page non vérifiée (CHROME_PATH ou --chrome)');
        return 1;
    }
    const { BASE, cmd, evaluate, exceptions, refused } = page;

    let passed = 0;
    const failures = [];
    try {
        const test = async (name, fn) => {
            try { await fn(); passed++; console.log('  ok  ', name); }
            catch (e) { failures.push(name); console.log('  FAIL', name); console.log('       ' + String(e.message || e).split('\n').join('\n       ')); }
        };

        for (const [label, size, problems] of [['téléphone', PHONE, phoneProblems], ['bureau', DESKTOP, desktopProblems]]) {
            await cmd('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: size.mobile });
            await cmd('Emulation.setTouchEmulationEnabled', size.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
            exceptions.length = 0;
            await cmd('Page.navigate', { url: `${BASE}/` });
            // Booted: window.kaona is set at the end of main.js.
            let booted = false;
            for (let i = 0; i < 150 && !booted; i++) {
                await sleep(200);
                try { booted = await evaluate(`!!(window.kaona && document.querySelector('#sidebar')?.children.length && document.readyState === 'complete')`); } catch { /* navigating */ }
            }
            if (!booted) {
                failures.push(`${label} : démarrage`);
                console.log(`  FAIL ${label} ${size.width} × ${size.height} : l'app n'a pas démarré en 30 s`);
                for (const e of exceptions.slice(0, 3)) console.log('       ' + String(e).split('\n')[0]);
                continue;
            }
            await evaluate('document.fonts.ready.then(() => true)');
            await sleep(300);
            // Each look; Uppwind's as it starts (the sidebar folded into its rail), then with its rail switched off.
            const variants = LOOKS.flatMap((look) => (look === 'uppwind' ? [[look, ''], [look, 'rail']] : [[look, '']]));
            for (const [look, off] of variants) {
                // The « Uppwind » theme is the dark palette with the Uppwind look: both are covered by the others.
                for (const [theme] of THEMES.filter(([id]) => id !== 'uppwind')) {
                    const named = look === 'kaona' ? `thème ${theme}` : `thème ${theme}, style ${look}${off ? ' sans ' + off : ''}`;
                    await test(`${label} ${size.width} × ${size.height}, ${named}`, async () => {
                        const set = `localStorage.removeItem('kaona:lookRail'), document.documentElement.dataset.lookOff = ${JSON.stringify(off)}, document.documentElement.dataset.look = ${JSON.stringify(look)}, document.documentElement.dataset.theme = ${JSON.stringify(theme)}`;
                        const m = await evaluate(`(${set}, new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => ${MEASURE})`);
                        if (m.theme !== theme) throw new Error(`le thème est resté ${m.theme}`);
                        if (shots) {
                            const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
                            fs.writeFileSync(path.join(shots, `layout-${size.width}x${size.height}-${theme}${look === 'kaona' ? '' : '-' + look}${off ? '-sans-' + off : ''}.png`), Buffer.from(data, 'base64'));
                        }
                        const p = problems(m);
                        if (p.length) throw new Error(p.join('\n'));
                    });
                }
            }
            await evaluate(`document.documentElement.dataset.look = 'kaona', document.documentElement.dataset.lookOff = ''`);
            await test(`${label} : aucune exception de la page au démarrage`, async () => {
                if (exceptions.length) throw new Error(exceptions.slice(0, 3).map((e) => String(e).split('\n')[0]).join('\n'));
            });
        }
        // The foot of the iPhone's page, on a page loaded anew (the state above it is not kept).
        await cmd('Emulation.setDeviceMetricsOverride', { width: IPHONE.width, height: IPHONE.height, deviceScaleFactor: 1, mobile: true });
        await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        exceptions.length = 0;
        await evaluate(`window.__old = true`);
        await cmd('Page.navigate', { url: `${BASE}/?bas` });
        let ready = false;
        for (let i = 0; i < 150 && !ready; i++) {
            await sleep(200);
            try { ready = await evaluate(`!!(!window.__old && window.kaona && document.querySelector('#player-bar .mu-np__txt'))`); } catch { /* navigating */ }
        }
        await test(`iPhone ${IPHONE.width} × ${IPHONE.height} : l'app démarre`, async () => { if (!ready) throw new Error("pas démarrée en 30 s"); });
        if (ready) {
            for (const strict of [false, true]) for (const kind of ['local', 'spotify', 'remote']) {
                const what = { local: 'titre local', spotify: 'titre Spotify', remote: 'un autre appareil joue' }[kind];
                await test(`iPhone, bas de l'écran, compte ${strict ? 'ordinaire' : 'admin'}, ${what}`, async () => {
                    const p = [];
                    // The right height, one read before the safe area was known, and a stale 0.
                    for (const reported of [IPHONE.tabs, IPHONE.tabs - IPHONE.safeBottom, 0]) {
                        const m = await evaluate(footMeasure({ kind, strict, reported }));
                        p.push(...footProblems(m, { kind }).map((x) => `hauteur annoncée ${reported}px : ${x}`));
                        if (shots) {
                            const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
                            fs.writeFileSync(path.join(shots, `bas-${strict ? 'ordinaire' : 'admin'}-${kind}-${reported}.png`), Buffer.from(data, 'base64'));
                        }
                    }
                    if (p.length) throw new Error(p.join('\n'));
                });
            }
            await test('iPhone, « en cours » d’un titre Spotify : ses boutons, son logo, aucune exception', async () => {
                await evaluate(footMeasure({ kind: 'spotify', strict: true, reported: IPHONE.tabs }));
                await evaluate('window.kaona.player.openFullscreen()');
                await sleep(500);
                const m = await evaluate(`({ more: !!document.querySelector('.mp-npfs.np-phone .np-more svg'), logo: !!document.querySelector('.mp-npfs .np-credit svg'), link: (document.querySelector('.mp-npfs .np-credit .sp-credit__go') || {}).textContent || '' })`);
                if (exceptions.length) throw new Error(exceptions.slice(0, 3).map((e) => String(e).split('\n')[0]).join('\n'));
                if (!m.more || !m.logo || !/SPOTIFY/.test(m.link)) throw new Error(`il manque un élément : ${JSON.stringify(m)}`);
            });
            await test('un avis se lit au-dessus du bandeau « Écouter ensemble », sur iPhone et sur Android', async () => {
                const p = [];
                await evaluate(`window.kaona.player.closeFullscreen(), new Promise((r) => setTimeout(r, 600))`);
                for (const native of [true, false]) for (const width of [360, 414, 880]) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width, height: IPHONE.height, deviceScaleFactor: 1, mobile: true });
                    const m = await evaluate(`(async () => {
                        const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; };
                        document.documentElement.classList.toggle('has-native-tabbar', ${native});
                        for (const el of document.querySelectorAll('.toast, .k-together')) el.remove();
                        window.kaona.together({ event: 'ended' });
                        window.kaona.together({ event: 'joined', role: 'guest' });
                        await new Promise((r) => setTimeout(r, 80));
                        const out = { toast: box('.toast'), band: box('.k-together') };
                        window.kaona.together({ event: 'ended' });
                        await new Promise((r) => setTimeout(r, 80));
                        return { ...out, after: box('.toast'), left: !!document.querySelector('.k-together') };
                    })()`);
                    const what = `${width}px${native ? ', barre d’onglets native' : ''}`;
                    if (!m.toast || !m.band) p.push(`${what} : ${JSON.stringify(m)}`);
                    else if (m.toast.bottom > m.band.top - 2) p.push(`${what} : l'avis finit à ${Math.round(m.toast.bottom)}px, le bandeau commence à ${Math.round(m.band.top)}px`);
                    if (m.left || !m.after || (m.toast && m.after.bottom <= m.toast.bottom)) p.push(`${what} : l'avis ne redescend pas une fois le bandeau parti`);
                }
                if (p.length) throw new Error(p.join('\n'));
            });
            await test('le panneau de la file finit au-dessus de la barre de lecture, sur iPhone et sur Android', async () => {
                const p = [];
                for (const native of [true, false]) for (const kind of native ? ['local', 'spotify'] : ['local']) for (const width of [320, 390, 660]) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width, height: IPHONE.height, deviceScaleFactor: 1, mobile: true });
                    await evaluate(footMeasure({ kind, strict: false, reported: IPHONE.tabs }));
                    const m = await evaluate(`(async () => {
                        const root = document.documentElement, box = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
                        root.classList.toggle('has-native-tabbar', ${native});
                        root.classList.toggle('os-android', ${!native});
                        for (const el of document.querySelectorAll('.toast, .k-together')) el.remove();
                        window.__kaonaFriends.toggle(true, 'queue');
                        await new Promise((r) => setTimeout(r, 400));
                        const out = { panel: box('.fpanel'), bar: box('#player-bar') };
                        window.__kaonaFriends.toggle(false);
                        root.classList.remove('os-android');
                        return out;
                    })()`);
                    const gap = Math.round(m.bar.top - m.panel.bottom);
                    if (gap < 8 || gap > 24 || m.panel.left < 0 || m.panel.right > width) p.push(`${native ? 'iPhone' : 'Android'}, ${kind}, ${width}px : le panneau finit à ${Math.round(m.panel.bottom)}px, la barre commence à ${Math.round(m.bar.top)}px`);
                }
                if (p.length) throw new Error(p.join('\n'));
            });
            await test('un avis se lit sur l’écran « en cours » et laisse passer le doigt', async () => {
                await cmd('Emulation.setDeviceMetricsOverride', { width: IPHONE.width, height: IPHONE.height, deviceScaleFactor: 1, mobile: true });
                await evaluate(footMeasure({ kind: 'local', strict: false, reported: IPHONE.tabs }));
                const m = await evaluate(`(async () => {
                    window.kaona.player.openFullscreen();
                    for (const el of document.querySelectorAll('.toast, .k-together')) el.remove();
                    window.kaona.together({ event: 'error', message: 'essai' });
                    await new Promise((r) => setTimeout(r, 700));
                    const el = document.querySelector('.toast'), b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, under = document.elementFromPoint(x, y);
                    el.style.pointerEvents = 'auto';
                    const front = document.elementFromPoint(x, y);
                    el.style.pointerEvents = '';
                    const play = document.querySelector('.mp-npfs.is-on [data-mu="toggle"], .mp-npfs.is-on .npfs__play'), q = play && play.getBoundingClientRect();
                    return { open: !!document.querySelector('.mp-npfs.is-on'), front: el.contains(front), through: !el.contains(under), clear: !!q && b.bottom < q.top - 40, disc: (() => { const d = document.querySelector('.mp-npfs.is-on .npfs__vinyl span').getBoundingClientRect(); return !d.width || Math.abs(d.width - d.height) < 1; })() };
                })()`);
                if (shots) fs.writeFileSync(path.join(shots, 'avis-en-cours.png'), Buffer.from((await cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
                if (!m.open || !m.front || !m.through || !m.clear || !m.disc) throw new Error(JSON.stringify(m));
            });
            await test('iPhone, « en cours » : une seule ligne de progression, un avis au-dessus de la pochette', async () => {
                const p = [];
                for (const { width, height, top, long } of NOW_PLAYING) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
                    await evaluate(footMeasure({ kind: 'local', strict: false, reported: IPHONE.tabs }));
                    const m = await evaluate(nowPlaying(top, long));
                    const what = `${width} × ${height}`;
                    for (const [name, b] of Object.entries(m.notices)) if (b.bottom > m.art.top) p.push(`${what} : l'avis ${name} finit à ${Math.round(b.bottom)}px, la pochette commence à ${Math.round(m.art.top)}px`);
                    if (!near(m.seek.top + m.seek.height / 2, m.bar.top + m.bar.height / 2)) p.push(`${what} : le curseur n'est pas centré sur la ligne`);
                    // Away from its knob, the slider over the line draws nothing.
                    const far = await drawn(page, '.mp-npfs .npfs__seek', { from: 0.4, to: 1 });
                    if (far > 6) p.push(`${what} : le curseur dessine une seconde ligne (écart de ${far} sur 255)`);
                    const knob = await drawn(page, '.mp-npfs .npfs__seek', { from: 0, to: 0.1 });
                    if (knob < 40) p.push(`${what} : le bouton du curseur ne se voit pas (écart de ${knob} sur 255)`);
                    if (shots) fs.writeFileSync(path.join(shots, `en-cours-${width}.png`), Buffer.from((await cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
                    await evaluate(`document.querySelectorAll('.toast').forEach((e) => e.remove()), window.kaona.player.closeFullscreen(), new Promise((r) => setTimeout(r, 500))`);
                }
                if (p.length) throw new Error(p.join('\n'));
            });
            await test('iPhone, « en cours » d’un autre appareil : la part jouée se voit sur la ligne', async () => {
                await evaluate(`(() => {
                    const el = document.createElement('div');
                    el.id = 'essai-ligne';
                    el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#222;padding:100px 24px';
                    el.innerHTML = '<input type="range" class="k-rnp__seek" min="0" max="100" value="50" style="--p:50%">';
                    document.body.append(el);
                })()`);
                const played = await drawn(page, '.k-rnp__seek', { from: 0.1, to: 0.4 });
                const left = await drawn(page, '.k-rnp__seek', { from: 0.6, to: 0.9 });
                await evaluate(`document.getElementById('essai-ligne').remove()`);
                if (played < left + 60) throw new Error(`part jouée ${played}, reste ${left} (sur 255)`);
            });
            await test(`iPad ${IPAD.width} × ${IPAD.height} : la barre de lecture et un avis finissent au-dessus de la barre d’onglets`, async () => {
                await cmd('Emulation.setDeviceMetricsOverride', { width: IPAD.width, height: IPAD.height, deviceScaleFactor: 1, mobile: true });
                await evaluate(`window.__old = true`);
                await cmd('Page.navigate', { url: `${BASE}/?ipad` });
                for (let i = 0; i < 150; i++) { await sleep(200); try { if (await evaluate(`!!(!window.__old && window.kaona && document.querySelector('#player-bar .mu-np__txt'))`)) break; } catch { /* navigating */ } }
                const m = await evaluate(`(async () => {
                    const root = document.documentElement, box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.height ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null; };
                    root.classList.add('has-native-tabbar');
                    root.style.setProperty('--k-sa-bottom', '${IPAD.safeBottom}px');
                    root.style.setProperty('--native-tabbar-h', '${IPAD.tabs}px');
                    window.kaona.together({ event: 'joined', role: 'guest' });
                    await new Promise((r) => setTimeout(r, 300));
                    return { bar: box('#player-bar'), main: box('.kaona__main'), tabs: box('.kaona__tabs'), toast: box('.toast'), band: box('.k-together') };
                })()`);
                if (shots) fs.writeFileSync(path.join(shots, 'ipad.png'), Buffer.from((await cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
                const p = [], top = IPAD.height - IPAD.tabs;
                if (!m.bar || m.bar.bottom > top) p.push(`la barre de lecture descend à ${m.bar && Math.round(m.bar.bottom)}px, la barre d'onglets commence à ${top}px`);
                if (m.bar && m.main.bottom > m.bar.top + 1) p.push(`la page passe sous la barre de lecture (${Math.round(m.main.bottom)}px)`);
                if (m.tabs) p.push('les onglets de la page restent sous la barre native');
                for (const [name, b] of [['un avis', m.toast], ['« Écouter ensemble »', m.band]]) if (!b || !m.bar || b.bottom > m.bar.top) p.push(`${name} est sur la barre de lecture (${b && Math.round(b.bottom)}px)`);
                if (m.toast && m.band && m.toast.right > m.band.left && m.toast.bottom > m.band.top && m.toast.top < m.band.bottom) p.push('un avis est sur « Écouter ensemble »');
                if (p.length) throw new Error(p.join('\n'));
            });
        }
        if (refused.size) console.log(`  (requêtes refusées : ${[...refused].join(', ')})`);
    } finally {
        await page.close();
    }

    if (failures.length) {
        console.log(`✗ mise en page : ${failures.length} échec(s), ${passed} passed`);
        return 1;
    }
    console.log(`✓ mise en page : ${passed} passed`);
    return 0;
}

main().then((code) => process.exit(code), (e) => { console.log(`✗ mise en page : ${e.message || e}`); process.exit(1); });
