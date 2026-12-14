// At this width: what the pill covers, what the banner covers, and what goes past the window's right edge
// (the bar, its tabs and round buttons, the player's bar, the window's buttons).
(() => {
    const kp = window.kaonaPlayer;
    const box = (el) => {
        const b = el.getBoundingClientRect();
        return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) };
    };
    const shown = (el) => {
        const b = el.getBoundingClientRect();
        if (b.width < 2 || b.height < 2) return false;
        const s = el.ownerDocument.defaultView.getComputedStyle(el);
        return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
    };
    const area = (a, c) => Math.max(0, Math.min(a.r, c.r) - Math.max(a.l, c.l)) * Math.max(0, Math.min(a.b, c.b) - Math.max(a.t, c.t));
    const pillEl = document.getElementById('player-switch');
    const pill = pillEl && !pillEl.hidden && shown(pillEl) ? box(pillEl) : null;
    const out = { mode: kp.mode, size: [innerWidth, innerHeight], docked: document.documentElement.hasAttribute('data-pill-docked'), pill };
    try {
        const frameEl = document.getElementById('frame-' + kp.mode);
        const d = kp.frames[kp.mode].document;
        const view = d.defaultView;
        const fr = box(frameEl);
        const inShell = (b) => ({ l: b.l + fr.l, t: b.t + fr.t, r: b.r + fr.l, b: b.b + fr.t });
        const name = (el) => (el.getAttribute('aria-label') || el.title || el.textContent || String(el.className) || el.tagName)
            .trim().replace(/\s+/g, ' ').slice(0, 24);
        const side = d.getElementById('sidebar');
        const items = side ? [...side.querySelectorAll('button, a, [class*="brand"]')].filter(shown) : [];
        const winbtns = [...d.querySelectorAll('.k-winbtn')].filter(shown);
        const bannerEl = d.querySelector('.update-banner');
        const banner = bannerEl && shown(bannerEl) ? bannerEl : null;
        const bannerParts = banner ? [banner, ...banner.querySelectorAll('button')] : [];
        const covered = [];
        if (pill) {
            for (const el of [...items, ...winbtns, ...bannerParts]) {
                const a = area(pill, inShell(box(el)));
                if (a > 4) covered.push(`${name(el)} (${a} px²)`);
            }
        }
        const underBanner = [];
        if (banner) {
            const bb = box(banner);
            for (const el of [...items, ...winbtns]) if (area(bb, box(el)) > 4) underBanner.push(name(el));
        }
        const edge = view.innerWidth + 1;
        const bars = [...d.querySelectorAll('#sidebar, .mp-bar, .k-winbar')].filter(shown);
        const past = [...bars, ...items, ...winbtns].filter((el) => box(el).r > edge).map((el) => `${name(el)} → ${box(el).r}`);
        Object.assign(out, {
            frame: fr,
            bar: side ? box(side) : null,
            items: items.length,
            nameShown: items.some((el) => /Kaona/.test(el.textContent || '')),
            banner: banner ? box(banner) : null,
            scroll: [d.documentElement.scrollWidth, d.documentElement.clientWidth],
            covered,
            underBanner,
            past,
        });
    } catch (e) {
        out.error = String(e);
    }
    console.log('[trial] measure ' + JSON.stringify(out));
})();
