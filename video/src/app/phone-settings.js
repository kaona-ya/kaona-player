// Réglages › Vidéo sur un téléphone, dans Kaolu Player : les cartes de renderSettingsView (app.js), rangées par usage
// dans la mise en page partagée avec Musique (player/phone-set.js). Chaque réglage garde son contrôle et ses écouteurs ;
// il est retrouvé par son repère data-set. Ce qui n'a pas de place prévue reste montré, à la fin de sa carte.

import { L } from './i18n.js';
import { acts, captioned, card, choice, el, fold, group, lead, setIcon, stateOf, toggle, toggleOf } from '../../../player/phone-set.js';

const text = (node) => String((node && node.textContent) || '').replace(/\s+/g, ' ').trim();
const strip = (node) => { if (node) node.removeAttribute('style'); return node; };

// Dit ailleurs sur un téléphone : le compte, le thème, l'accent et les sons dans Général, la couleur de l'affiche
// suivie depuis Musique, la version avec les mises à jour.
const ELSEWHERE = ['account', 'sounds', 'about', 'nav', 'theme', 'accent', 'living', 'livingAmount'];

/** « Réglages », et l'accès aux sources communes à Musique et à Vidéo. */
export function phoneVideoHead(title, name, manage) {
    const b = el('button', 'kset__sources', setIcon('cloud', 16, 1.7), el('span', '', name));
    b.type = 'button';
    b.addEventListener('click', manage);
    return el('div', 'page__head', title, el('div', 'page__actions', b));
}

export function phoneVideo(cards, manage) {
    const page = el('div', '');
    page.append(...cards.filter((x) => x && x.nodeType === 1));
    const one = (key) => page.querySelector(`[data-set="${key}"]`);
    const out = (node) => { if (node) node.remove(); return node; };
    const field = (key) => { const c = one(key); return c && out(c.closest('.form-field') || c); };
    for (const key of ELSEWHERE) { const c = one(key); if (c) out(c.closest('.form-field, .choice, .card-panel') || c); }

    /** Un champ de l'appli : une liste devient une ligne, un curseur reste sous son nom. */
    const line = (box, note = '') => {
        if (!box) return null;
        const label = box.querySelector(':scope > :is(label, span)');
        const hint = text(box.querySelector(':scope > :is(.form-field__hint, .lib-dim)'));
        const select = box.querySelector('select');
        if (select) return choice(text(label), [note, hint].filter(Boolean).join(' '), select);
        const tick = box.querySelector('input[type="checkbox"]');
        if (tick) return toggle(text(tick.closest('label')), hint, tick);
        strip(box).className = 'pset__field';
        return box;
    };
    const at = (key, note) => line(field(key), note);
    const tiles = (key, n, named = true) => {
        const box = one(key);
        if (!box) return null;
        out(box);
        const grid = box.querySelector('.choice__grid');
        grid.className = 'pset__tiles';
        grid.style.setProperty('--n', n);
        for (const svg of grid.querySelectorAll('.choice__svg')) svg.parentElement.classList.add('pset__drawn');
        return captioned(named ? text(box.querySelector('.choice__label')) : '', grid);
    };
    /** Les champs restés dans une carte, puis ses paragraphes et ses blocs. */
    const rest = (root) => (root ? [...root.querySelectorAll('.form-field')].map((x) => line(out(x))) : []);
    const titled = (root) => { const title = root && root.querySelector('.card-panel__title'); return title ? text(out(title)) : ''; };
    /** Une carte entière sous son nom. */
    const whole = (key, state, about = '') => {
        const root = out(one(key));
        if (!root) return null;
        const name = titled(root);
        return fold(key, name, state, about, root.querySelector('.form-field') ? rest(root) : null, ...[...root.children].map(strip));
    };

    const profile = one('profile');
    const applied = text(profile && profile.querySelector('[data-set="applied"]'));
    const kept = text(profile && profile.querySelector('[data-set="kept"]'));
    const linking = profile && profile.querySelector('form');
    const trackers = out(profile && profile.querySelector('.trackers'));
    const engine = one('engine');
    const how = text(engine && engine.querySelector(':scope > .card-panel__desc'));
    const subs = out(one('subs'));
    const offer = subs && subs.querySelector('[data-set="offerSubs"]');
    const offered = offer ? line(out(offer.closest('.form-field'))) : null;
    const subsNote = text(subs && subs.querySelector(':scope > .card-panel__desc'));
    const badges = one('badges') ? text(one('badges').querySelector('.choice__label')) : '';
    const badge = tiles('badges', 2, false);
    const pack = field('badgePack');
    const packNote = one('packNote');
    const device = one('device');
    if (device) titled(device);
    const staff = page.querySelector('.settings-staff');
    const notif = one('notif');
    const pip = field('autoPip');

    const parts = [
        group('cloud', L('Sources'),
            card(sourceLines(out(one('sources')), manage)),
            card(who(profile),
                trackers ? fold('trackers', text(out(trackers.querySelector('.card-panel__title'))), '', text(out(trackers.querySelector(':scope > .card-panel__desc'))), strip(trackers)) : null,
                linking ? linkFold(linking) : null)),
        out(staff),
        group('subs', L('Langues et sous-titres'), card(
            at('audioLang', applied), at('subtitleLang', applied), at('forcedOnly', applied), at('seriesTracks'), offered,
            subs ? fold('subs', L('Aspect des sous-titres'), (box) => { const v = [...box.querySelectorAll('.pset__val')].map(text); return [v[1], v[2]].filter(Boolean).join(', '); }, subsNote, subs.querySelector('.sub-preview'), rest(subs)) : null)),
        group('play', L('Lecture'),
            card(at('binge'), at('stillThere'), at('autoSkip'), pip ? toggleOf(text(pip.querySelector('label')), text(pip.querySelector('.form-field__hint')), pip.querySelector('select'), 'yes') : null),
            card(fold('playing', L('Pendant la lecture'), (box) => stateOf(box, 1), '', tiles('skin', 2), at('clock'), at('endTime'), at('formatFlash'), at('indicators')),
                badge ? fold('badges', badges, (box) => stateOf(box, 1), '', badge, line(pack), out(packNote) ? lead(text(packNote)) : null) : null)),
        group('image', L('Image'), card(
            at('dolbyVision', kept), at('hdr10Plus', kept), at('hdrPriority', kept), at('grain'), at('dim'), at('hdrSubs'), at('autoHz'), at('tvMotion'), rest(one('hdr')))),
        group('film', L('Films et séries'), card(tiles('names', 2), tiles('posters', 3), at('antiSpoiler'), rest(page.querySelector('.appearance')))),
        group('phone', L('Ce téléphone'), card(
            notif ? whole('notif', (box) => [...box.querySelectorAll('.kset__row--check')].filter((r) => r.querySelector('input').checked && r.querySelector('input').id !== 'set-notif-quiet').map((r) => text(r.querySelector('b'))).slice(0, 2).join(', ') || L('Désactivé'), text(out(notif.querySelector(':scope > .card-panel__desc')))) : null,
            device ? fold('device', L('Ce qu’il sait lire'), canPlay, how, out(device).querySelector('.kv-device')) : null,
            whole('speed', ''),
            whole('soundbar', (box) => stateOf(box, 1)),
            rest(engine), rest(profile))),
    ].flat();
    for (const node of [profile, engine, one('hdr'), page.querySelector('.appearance')]) out(node);
    // Une carte sans place prévue : entière, sous son nom.
    const others = [...page.children].filter((x) => x.childElementCount).map((x) => { const name = titled(x); return [name ? el('h2', 'kset__h', el('span', '', name)) : null, card(...[...x.children].map(strip))]; });
    const credit = document.createElement('p');
    credit.textContent = L('Cette application utilise TMDB et les API de TMDB, mais n’est ni approuvée, ni certifiée, ni autrement validée par TMDB.');
    return el('div', 'kset pset pset--video', ...parts, ...others.flat(), el('div', 'kset__legal', credit));
}

// Les premiers formats que cet appareil lit, pour la ligne de la partie fermée.
const canPlay = (box) => [...box.querySelectorAll('.kv-device__sec dd')].filter((x) => text(x) === L('oui') && x.previousElementSibling && text(x.previousElementSibling) !== 'HDR').slice(0, 4).map((x) => text(x.previousElementSibling)).join(', ');

// Les sources, une par ligne ; celles que Musique et Vidéo partagent se règlent dans « Sources & comptes ».
function sourceLines(box, manage) {
    if (!box) return [];
    const rows = [...box.querySelectorAll('.sources-card__row')].map((row) => {
        const [icon, name] = [row.querySelector('svg'), row.querySelector('.sources-card__name')];
        const mark = el('span', 'pset__ico pset__lead-ico', icon);
        const said = name.querySelector('small');
        row.className = 'kset__row pset__go';
        row.replaceChildren(mark, el('span', 'kset__txt', el('b', '', text(name.querySelector('strong'))), said), setIcon('go', 17, 1.8, 'pset__chev'));
        return row;
    });
    const add = box.querySelector('.sources-card__add');
    const menu = box.querySelector('.sources-card__menu');
    const none = rows.length ? null : box.querySelector(':scope > .lib-dim');
    for (const b of menu ? menu.children : []) {
        const [icon, name] = [b.querySelector('svg'), b.querySelector('strong')];
        const said = b.querySelector('small');
        b.className = 'kset__row pset__go';
        b.replaceChildren(el('span', 'pset__ico pset__lead-ico', icon), el('span', 'kset__txt', el('b', '', text(name)), said), setIcon('go', 17, 1.8, 'pset__chev'));
    }
    if (menu) menu.className = 'pset__menu';
    if (add) add.className = 'btn';
    if (manage) {
        for (const b of [...rows, ...(menu ? menu.children : [])]) {
            if (b.dataset.server !== undefined) b.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); manage(); }, true);
        }
    }
    return [rows, none ? el('p', 'pset__block pset__who', text(none)) : null, acts([...box.querySelectorAll('.sources-card__profiles > .btn')], add), menu];
}

// Ce que « Mon profil » dit de plus que Général : pas de profil, un profil qui ne s'ouvre pas, l'administration refusée.
function who(profile) {
    const said = profile ? [...profile.querySelectorAll(':scope > [data-set="who"], :scope > .admin-access')] : [];
    return said.map((x) => { x.remove(); strip(x).className = 'pset__block pset__who'; return x; });
}

function linkFold(form) {
    const [title, note] = [form.querySelector('.card-panel__title'), form.querySelector('.card-panel__desc')];
    const [name, about] = [text(title), text(note)];
    for (const x of [title, note]) if (x) x.remove();
    form.remove();
    strip(form).className = 'form';
    for (const x of form.querySelectorAll('[style]')) x.removeAttribute('style');
    return fold('link', name, '', about, form);
}
