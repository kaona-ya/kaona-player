// Masquer une rubrique de l'accueil (Lucas, 25 nov.) : au survol du titre, un petit bouton « Masquer » ; au clic
// droit (ou en appui long au doigt) sur l'en-tête, « Masquer la rubrique ». Une rubrique masquée disparaît
// entièrement ; en bas de l'accueil, « Rétablir une rubrique » liste celles qui le sont. Retenu par profil sur
// l'appareil (localStorage, home-rows-core.js).
//
// Toute rubrique qui a un en-tête `.section__head > .section__title` est prise, y compris celles qui arrivent
// après coup (« À découvrir », « Parce que vous écoutez … », Découvrir) : la page est observée. Une rubrique
// peut donner son identité avec `data-home-row="id"` (et `data-home-row-label`) ; sans en-tête, elle n'a pas
// de bouton mais reste masquée si son id l'est.

// Son style (home-rows-hide.css) est importé par src/main.js : app.js est aussi lu par les tests de node.
import { rowIdentity, readHiddenRows, writeHiddenRows, withHidden, withShown } from './home-rows-core.js';
import { L, frOf } from './i18n.js';

const states = new WeakMap(); // main → { observer, opts, bar, queued }
const lists = new Map(); // profil → rubriques masquées (gardées en mémoire si le stockage refuse)

// Un œil barré, en trait fin.
const EYE_OFF =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 3l18 18"/><path d="M10.6 5.1A9.9 9.9 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.3 2.4-2.6 3.7"/>' +
    '<path d="M6.6 6.6C4.4 8 2.8 10.1 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5.1-1.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
}

function profileOf(st) {
    try {
        return String(st.opts.profile?.() || 'local');
    } catch {
        return 'local';
    }
}
function hiddenList(st) {
    const p = profileOf(st);
    if (!lists.has(p)) lists.set(p, readHiddenRows(p));
    return lists.get(p);
}
function saveList(st, list) {
    const p = profileOf(st);
    lists.set(p, list);
    writeHiddenRows(p, list);
    scan(st.main, st);
}

function hideRow(st, row) {
    const id = row.dataset.hrhId;
    if (!id) return;
    saveList(st, withHidden(hiddenList(st), { id, label: row.dataset.hrhLabel || id }));
}

function openRowMenu(st, row, at) {
    if (typeof st.opts.openMenu !== 'function') return;
    st.opts.openMenu(at, [{ label: 'Masquer la rubrique', onSelect: () => hideRow(st, row) }]);
}

function openRestoreMenu(st, btn) {
    const list = hiddenList(st);
    if (!list.length || typeof st.opts.openMenu !== 'function') return;
    const r = btn.getBoundingClientRect();
    const entries = [{ heading: 'Rubriques masquées' }];
    for (const x of list) entries.push({ label: x.label, onSelect: () => saveList(st, withShown(hiddenList(st), x.id)) });
    if (list.length > 1) entries.push({ sep: true }, { label: 'Tout rétablir', onSelect: () => saveList(st, withShown(hiddenList(st))) });
    // Au-dessus du bouton (le menu se recale tout seul dans la fenêtre).
    st.opts.openMenu({ clientX: r.left, clientY: r.top - 8 - 36 * entries.length }, entries);
}

// L'en-tête d'une rubrique : le bouton au survol, le clic droit, l'appui long au doigt.
function equipHead(st, head, title, row) {
    head.dataset.hrhDone = '1';
    if (st.opts.tv) return; // la télécommande : pas de bouton de plus dans le parcours des flèches
    const btn = el('button', 'hrh-hide');
    btn.type = 'button';
    btn.title = L('Masquer');
    btn.setAttribute('aria-label', L('Masquer la rubrique « {name} »', { name: L(row.dataset.hrhLabel) }));
    btn.innerHTML = EYE_OFF;
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        hideRow(st, row);
    });
    title.append(btn);
    head.addEventListener('contextmenu', (e) => {
        // Pris ici : le menu du clic droit de l'appli (setupContextMenu) laisse passer un événement déjà pris.
        e.preventDefault();
        openRowMenu(st, row, e);
    });
    let timer = null;
    let start = null;
    let fired = false;
    const cancel = () => {
        clearTimeout(timer);
        timer = null;
    };
    head.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        fired = false;
        start = { x: e.clientX, y: e.clientY };
        cancel();
        timer = setTimeout(() => {
            fired = true;
            openRowMenu(st, row, { clientX: start.x, clientY: start.y });
        }, 550);
    });
    head.addEventListener('pointermove', (e) => {
        if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
    });
    head.addEventListener('pointerup', cancel);
    head.addEventListener('pointercancel', cancel);
    // L'appui long ne vaut pas un toucher (« Tout voir » ne s'ouvre pas derrière le menu).
    head.addEventListener(
        'click',
        (e) => {
            if (!fired) return;
            fired = false;
            e.preventDefault();
            e.stopPropagation();
        },
        true
    );
}

function scan(main, st) {
    if (!st.bar || !st.bar.isConnected) return;
    const hidden = new Set(hiddenList(st).map((x) => x.id));
    for (const title of main.querySelectorAll('.section__head > .section__title')) {
        const head = title.parentElement;
        const row = head.closest('[data-home-row], section, .section') || head.parentElement;
        if (!row || row === main || row.contains(main)) continue;
        if (!row.dataset.hrhId) {
            const who = rowIdentity({ dataId: row.dataset.homeRow, dataLabel: row.dataset.homeRowLabel, classes: row.classList, title: frOf(title.textContent) });
            if (!who.id) continue;
            row.dataset.hrhId = who.id;
            row.dataset.hrhLabel = who.label;
        }
        if (!head.dataset.hrhDone) equipHead(st, head, title, row);
        row.classList.toggle('hrh-hidden', hidden.has(row.dataset.hrhId));
    }
    // Les rubriques sans en-tête qui se nomment elles-mêmes (data-home-row).
    for (const row of main.querySelectorAll('[data-home-row]')) {
        row.classList.toggle('hrh-hidden', hidden.has(row.dataset.homeRow));
    }
    st.bar.hidden = hidden.size === 0;
    // Toujours en bas, même sous ce qui arrive après coup.
    if (main.lastElementChild !== st.bar) main.append(st.bar);
}

/**
 * À appeler à la fin du dessin de l'accueil. `opts` : { profile: () => string, openMenu: (event, entries) => void,
 * tv: boolean } ; `openMenu` est le menu en verre du clic droit de l'appli (openContextMenu).
 */
export function decorateHomeRows(main, opts = {}) {
    // Sans vrai DOM (les tests de node) : rien.
    if (!main || typeof main.querySelectorAll !== 'function' || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    let st = states.get(main);
    if (!st) {
        st = { main, opts, bar: null, queued: false };
        if (typeof MutationObserver === 'function') {
            st.observer = new MutationObserver(() => {
                if (st.queued || !st.bar || !st.bar.isConnected) return;
                st.queued = true;
                const run = () => {
                    st.queued = false;
                    scan(main, st);
                };
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
                else setTimeout(run, 0);
            });
            st.observer.observe(main, { childList: true, subtree: true });
        }
        states.set(main, st);
    }
    st.opts = opts;
    for (const old of main.querySelectorAll(':scope > .hrh-restore')) old.remove();
    const bar = el('div', 'hrh-restore');
    const btn = el('button', 'hrh-restore__btn', 'Rétablir une rubrique');
    btn.type = 'button';
    btn.addEventListener('click', () => openRestoreMenu(st, btn));
    bar.append(btn);
    bar.hidden = true;
    st.bar = bar;
    main.append(bar);
    scan(main, st);
}
