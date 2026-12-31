// Réglages on a phone, inside Kaolu Player: « Général » and « Musique » as cards on one column (player/phone-set.js),
// with the sections views.js makes and their own listeners. Nothing here is drawn on a computer nor on the TV.

import { h } from './dom.js';
import { t } from './i18n.js';
import { rowsOf, partsOf, setRow, setCard, setGroup } from './settings-sheet.js';
import { acts, captioned, card, fold, goRow, group, info, lead, lineOf, listsAsChoices, stateOf } from '../../player/phone-set.js';

const off = () => t('views.settings.crossfadeOff');
const part = (list, name) => list.filter((el) => el.dataset.part === name);
/** The lines of a section, its lists as choices. */
const lines = (nodes) => [...listsAsChoices(h('div', null, rowsOf(nodes))).childNodes];
const text = (el) => String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const plain = (btn, danger = false) => { btn.className = 'btn' + (danger ? ' btn--danger' : ''); return btn; };

// A section whose box draws itself again when it has read the server: kept whole, shut under its name.
function wholeFold(key, section, state) {
    const p = partsOf(section);
    if (!p) return null;
    if (p.head) p.head.remove();
    if (p.note) { const first = section.querySelector(':scope > p'); if (first) first.remove(); }
    // The stride draws itself again too, title and all: its own rules stay on it (player/phone-set.css).
    section.className = section.classList.contains('fx--stride') ? 'pset__sec fx--stride' : 'pset__sec';
    return fold(key, p.title, state, p.note, section);
}

// ----- Général ------------------------------------------------------------------------------------------------

// Signed in: who he is and what he does with it, then his devices, the people he blocked, his data, and the way out.
function accountParts(form, dataSection) {
    const kids = [...form.children];
    const one = (sel) => kids.find((el) => el.matches(sel)) || null;
    const who = one('.set-acct');
    if (!who) return [card(h('div', { class: 'section--profile' }, form)), card(dataFold(dataSection))];
    const row = one('.form__row');
    const button = (name) => row && row.querySelector(`[data-act="${name}"]`);
    const [leave, erase, link] = ['out', 'delete', 'link'].map(button);
    const edit = who.querySelector('.set-acct__edit');
    const people = kids.filter((el) => el.matches('.kinbox-blocked'));
    const devices = people.find((el) => el.matches('.ksessions'));
    const blocked = people.find((el) => el !== devices);
    const rest = kids.filter((el) => el !== who && el !== row && !people.includes(el) && !el.matches('.kv, .kaccess-note, .form'));
    const jellyfin = rest.length ? lines(rest.flatMap((el) => [...el.children])) : [];
    const counts = one('.kv');
    if (counts) counts.replaceChildren(...[...counts.querySelectorAll('dt')].map((dt) => h('div', null, h('dd', null, text(dt.nextElementSibling)), h('dt', null, text(dt)))));
    const inFold = (key, el, state) => {
        if (!el) return null;
        const [title, note] = [text(el.querySelector('.kinbox-blocked__title')), el.querySelector(':scope > p')];
        const said = text(note);
        el.querySelector('.kinbox-blocked__title').remove();
        if (note) note.remove();
        return fold(key, title, state, said, el);
    };
    if (leave) lineOf(leave, '');
    if (erase) lineOf(erase, '', '', 'pset__danger');
    return [
        card(who, one('.kaccess-note'), counts && counts.childElementCount ? counts : null,
            acts(edit ? plain(edit) : null, link ? plain(link) : null), kids.filter((el) => el.matches('.form'))),
        card(inFold('devices', devices, (box) => { const n = box.querySelectorAll('.kinbox-blocked__row').length; return n ? String(n) : text(box.querySelector('.muted')); }),
            inFold('blocked', blocked, (box) => { const list = [...box.querySelectorAll('.kinbox-blocked__row b')].map(text); return list.length ? list.join(', ') : text(box.querySelector('.kinbox-blocked__list')); }),
            jellyfin, dataFold(dataSection), leave, erase),
    ];
}

function dataFold(section) {
    const { title, note, kids } = partsOf(section);
    const buttons = [...section.querySelectorAll(':scope > .form__row > .btn')];
    return fold('data', title, buttons.map(text).join(', '), note, acts(buttons.map((b) => plain(b))), kids.filter((el) => el.matches('.home-hidden')));
}

export function phoneGeneral({ account, dataSection, sources, sourcesNote = '', go, langWheel, themeWheel, look, lookCard, accentRow, appIcon, sounds, soundTitle, soundNote, updates, version, copyJournal, legal = [], licence = [], bug }) {
    const src = partsOf(sources);
    const icons = partsOf(appIcon);
    const swatches = look && look.swatches;
    const themes = [setRow(t('setSheet.lang'), '', langWheel), themeWheel ? setRow(t('themes.theme'), '', themeWheel) : null];
    for (const row of themes) if (row) row.classList.add('has-wheel');
    return [
        group('person', t('setSheet.account'), ...accountParts(account, dataSection)),
        group('cloud', src.title, card(
            src.kids.map((el) => (el.matches('.src-rows') ? el : el.matches('p') ? info(text(el), '') : null)),
            h('div', { class: 'pset__block' }, lead(src.note), lead(sourcesNote)),
            go ? goRow(t('views.summary.manage'), '', () => go('/sources')) : null)),
        setGroup(t('setSheet.look'), 'palette',
            setCard([...themes,
                swatches ? captioned(t('themes.accent'), swatches) : null, ...rowsOf([accentRow])]),
            lookCard,
            look ? card(look.buttons ? captioned(t('themes.buttons'), look.buttons) : null, rowsOf([look.living]), glowLine(look.glow)) : null),
        group('phone', t('phoneSet.phone'), card(
            icons ? listsAsChoices(h('div', null, setRow(icons.title, icons.note, icons.kids[0].querySelector('select')))).firstElementChild : null,
            sounds ? fold('sounds', soundTitle, (box) => { const main = box.querySelector('.ksons__ligne--general input'); return main && !main.checked ? off() : soundNote; }, '', sounds) : null)),
        setGroup(t('views.settings.updates'), 'refresh', card(
            updates || info(version, ''),
            lineOf(copyJournal, t('views.settings.journalHint'), 'copy'))),
        h('div', { class: 'kset__legal' }, h('span', null, t('views.settings.licence'), ' '), licence, legal),
        bug,
    ].flat();
}

function glowLine(row) {
    if (!row) return null;
    const [name, range, value] = row.children;
    row.className = 'pset__slide';
    for (const el of [row, name, range, value]) for (const p of ['alignItems', 'gap', 'marginTop', 'fontSize', 'minWidth', 'textAlign', 'maxWidth']) el.style[p] = '';
    name.className = value.className = '';
    range.setAttribute('aria-label', text(name));
    row.replaceChildren(h('span', { class: 'pset__slide-top' }, name, value), range);
    return row;
}

// ----- Musique ------------------------------------------------------------------------------------------------

export function phoneMusic({ playback, fallback, soundSheet, soundNote, native, stride, probe, dataUsage, offline, scrobble, history, screen }) {
    const rows = [...playback.children].filter((el) => !el.matches('.section__title'));
    const [quality, journal, toServer] = ['quality', 'journal', 'scrobble'].map((name) => part(rows, name));
    const online = rows.filter((el) => el.dataset.fold === 'online');
    const apart = [...quality, ...journal, ...toServer, ...online];
    // What the quality costs is said over each of the two lists.
    if (quality.length === 3) quality.splice(1, 0, quality[2].cloneNode(true));
    const back = partsOf(fallback);
    const data = partsOf(dataUsage);
    // What was used, written again as it is counted: the state of the shut part.
    const used = dataUsage ? dataUsage.querySelector(':scope > p > span') : null;
    const away = partsOf(offline);
    const page = partsOf(screen);
    const sound = partsOf(native);
    const spot = partsOf(probe);
    const count = away ? part(away.kids, 'count')[0] : null;
    const manage = away ? away.kids[away.kids.length - 1] : null;
    const offlineRows = away ? away.kids.filter((el) => el !== count && el !== manage) : [];
    if (sound) for (const el of sound.kids) el.className = 'check';
    return [
        group('play', t('setSheet.playback'),
            card(lines(rows.filter((el) => !apart.includes(el)))),
            card(back ? fold('fallback', back.title, (box) => { const main = box.querySelector('input[type="checkbox"]'); return main && main.checked ? stateOf(box) : off(); }, back.note, lines(back.kids.filter((el) => el.dataset.part !== 'no-video'))) : null,
                fold('online', t('setSheet.online'), (box) => [...box.querySelectorAll('.kset__row--check')].filter((r) => r.querySelector('input').checked).map((r) => r.dataset.short).join(', ') || off(), '', onlineLines(online)),
                lines(journal))),
        setGroup(t('setSheet.sound'), 'computer', card(
            soundSheet ? goRow(soundNote, '', soundSheet) : null,
            sound ? lines(sound.kids) : null,
            stride ? wholeFold('stride', stride, (box) => { const main = box.querySelector('.check input'); return main && main.checked ? text(box.querySelector('.stride__live')) : off(); }) : null,
            spot ? info(spot.title, spot.kids[1], spot.kids[0]) : null)),
        group('down', t('phoneSet.data'), card(
            lines(quality),
            data ? fold('data-use', data.title, used, '', lines(data.kids.filter((el) => el.tagName !== 'P' || el.classList.contains('muted')))) : null,
            away ? fold('offline', away.title, text(count), '', lines(offlineRows), offlineActs(manage)) : null)),
        setGroup(t('common.library'), 'library', card(
            wholeFold('scrobble', scrobble, (box) => { const linked = [...box.querySelectorAll('.scrobble__row')].filter((r) => r.querySelector('.btn--danger')).map((r) => [r.querySelector('strong'), r.querySelector('b')].map(text).filter(Boolean).join(' · ')); return linked.join(', ') || (box.querySelector('.scrobble__row') ? off() : text(box)); }),
            wholeFold('history', history, (box) => text(box.querySelector('.hist-import__summary') || box.querySelector('.muted'))),
            lines(toServer))),
        page ? setGroup(t('setSheet.look'), 'palette', card(fold('screen', page.title, (box) => [...box.querySelectorAll('.npbg-set__chip[aria-checked="true"]')].slice(0, 2).map(text).join(', '), '', page.kids))) : [],
    ].flat();
}

function onlineLines(rows) {
    const out = lines(rows);
    // What each one looks for, for the line of the shut part.
    const said = [t('live.artLabel'), t('lyricsPanel.title'), t('credits.title')];
    out.forEach((row, n) => { if (row.dataset) row.dataset.short = said[n] || text(row.querySelector('b')); });
    return out;
}

function offlineActs(row) {
    if (!row) return null;
    const link = row.querySelector('a');
    const wipe = row.querySelector('button');
    return [link ? goRow(text(link), '', () => { location.hash = '#/offline'; }) : null, wipe ? acts(plain(wipe, true)) : null];
}
