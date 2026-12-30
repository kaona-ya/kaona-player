// La télé du salon dans la Télécommande (Lucas, 23 nov., sur l'iPhone) : « Allumer la box », allumer et
// éteindre la télé LG, le volume et l'entrée HDMI. Le lecteur réseau fait le travail (kaona-api tv.js) : il réveille la
// télé par le réseau, ce qu'un iPhone ne peut pas faire, et lui parle (webOS). La box Xiaomi suit la télé par
// HDMI-CEC : « Allumer la box », c'est la télé réveillée puis son entrée.
//
// Réservé à l'administrateur (app.js le décide) : c'est la télé de Lucas, pas celle des autres profils.
// Construit à la main (createElement), comme towatch-video.js ; son CSS est dans theme.css (.tvs-*).

import { L } from './i18n.js';

const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
};
const SVG = (d, size = 20) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
    power: '<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
    box: '<rect x="4" y="9" width="16" height="7" rx="2"/><path d="M8 19h8"/><circle cx="16.5" cy="12.5" r="0.8"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    mute: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l4 6M21 9l-4 6"/>',
    sound: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
};
const POWER_WORDS = { on: 'allumée', veille: 'en veille', off: 'éteinte', inconnu: '' };

function button(cls, icon, label, onClick) {
    const b = el('button', 'tvs-btn ' + cls);
    b.type = 'button';
    b.innerHTML = icon ? SVG(ICONS[icon]) : '';
    b.append(el('span', 'tvs-btn__label', label));
    b.addEventListener('click', onClick);
    return b;
}

/**
 * La section « TV du salon » : null si rien à montrer (pas connecté au Kaolu Account, ou client sans ces appels).
 * `getToken()` : le jeton Jellyfin du profil (kaona-api vérifie à chaque fois qu'il administre le lecteur réseau).
 * `defaults()` : l'adresse et l'entrée de la box que connaît l'ordinateur (réglages tv:lgIp, tv:lgInput), pour
 * préremplir le réglage.
 */
export function tvSalonSection({ getKaona, getToken = () => '', toast = () => {}, haptic = () => {}, defaults = async () => ({}) }) {
    const kaona = getKaona();
    if (!kaona || typeof kaona.tvState !== 'function' || (kaona.isSignedIn && !kaona.isSignedIn())) return null;
    const section = el('section', 'tvs');
    const head = el('div', 'tvs__head');
    const title = el('h2', 'tvs__title', L('TV du salon'));
    const status = el('span', 'tvs__status', '');
    head.append(title, status);
    const body = el('div', 'tvs__body');
    section.append(head, body);
    let st = null;
    let busy = false;
    let timer = null;

    const call = async (fn, { quiet = false } = {}) => {
        if (busy) return;
        busy = true;
        section.classList.add('is-busy');
        try {
            st = await fn();
            paint();
        } catch (e) {
            const msg = String((e && e.message) || e);
            // Les routes pas encore sur le lecteur réseau : la section reste discrète.
            if (/404|introuvable|not found/i.test(msg) && !st) { section.hidden = true; return; }
            if (!quiet) toast('TV : ' + msg);
        } finally {
            busy = false;
            section.classList.remove('is-busy');
        }
    };
    const act = (name, extra) => () => {
        haptic(name === 'box' || name === 'alimentation' ? 'medium' : 'light');
        if (name === 'box') status.textContent = L('Allumage de la télé…');
        call(() => kaona.tvAct(name, extra || {}, getToken()));
    };
    const refresh = () => call(() => kaona.tvState(getToken()), { quiet: true });

    function settingsForm(c) {
        const form = el('form', 'tvs__form');
        const field = (label, value, placeholder) => {
            const wrap = el('label', 'tvs__field');
            wrap.append(el('span', null, label));
            const input = el('input');
            input.value = value || '';
            input.placeholder = placeholder;
            input.autocapitalize = 'off';
            input.spellcheck = false;
            wrap.append(input);
            form.append(wrap);
            return input;
        };
        const ip = field('Adresse de la télé', c.ip, '192.0.2.10');
        const mac = field('Adresse MAC (pour l’allumer)', c.mac, '64:e4:a5:…');
        const box = field('Entrée de la box', c.boxInput, 'HDMI_2');
        const save = el('button', 'btn', L('Enregistrer'));
        save.type = 'submit';
        form.append(save);
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            call(() => kaona.tvSettings({ ip: ip.value.trim(), mac: mac.value.trim(), boxInput: box.value.trim().toUpperCase() }, getToken()));
        });
        return form;
    }

    function paint() {
        body.replaceChildren();
        if (!st) return;
        status.textContent = st.configured && st.paired ? POWER_WORDS[st.power] || '' : '';
        section.dataset.power = st.power || '';
        if (!st.configured) {
            body.append(el('p', 'tvs__hint', L('Réglez la télé LG du salon une fois : son adresse, son adresse MAC et l’entrée HDMI de la box.')));
            const form = settingsForm(st);
            body.append(form);
            defaults().then((d) => {
                const [ip, , box] = form.querySelectorAll('input');
                if (d && d.ip && !ip.value) ip.value = d.ip;
                if (d && d.boxInput && !box.value) box.value = d.boxInput;
            }).catch(() => {});
            return;
        }
        if (!st.paired) {
            body.append(
                el('p', 'tvs__hint', L('La télé allumée, touchez « Appairer » puis acceptez la demande qui s’affiche sur la télé (une seule fois).')),
                button('tvs-btn--wide', 'power', L('Appairer la télé'), act('appairer'))
            );
            return;
        }
        const on = st.power === 'on';
        const main = el('div', 'tvs__main');
        main.append(
            button('tvs-btn--primary', 'box', L('Allumer la box'), act('box')),
            button(on ? 'is-on' : '', 'power', on ? L('Éteindre la TV') : L('Allumer la TV'), act('alimentation'))
        );
        const vol = el('div', 'tvs__volume');
        const level = el('span', 'tvs__level', st.volume == null ? '–' : String(st.volume));
        vol.append(
            button('tvs-btn--round', 'minus', L('Volume moins'), act('volume-moins')),
            level,
            button('tvs-btn--round', 'plus', L('Volume plus'), act('volume-plus')),
            button('tvs-btn--round' + (st.muted ? ' is-on' : ''), st.muted ? 'mute' : 'sound', st.muted ? L('Remettre le son') : L('Couper le son'), act('muet'))
        );
        vol.classList.toggle('is-off', !on);
        const inputs = el('div', 'tvs__inputs');
        for (const i of st.inputs || []) {
            const chip = el('button', 'tvs-chip' + (i.id === st.boxInput ? ' is-box' : ''), i.label && i.label !== i.id ? `${i.label}` : i.id.replace('_', ' '));
            chip.type = 'button';
            chip.title = i.id;
            chip.addEventListener('click', act('entree', { input: i.id }));
            inputs.append(chip);
        }
        inputs.classList.toggle('is-off', !on);
        body.append(main, vol);
        if ((st.inputs || []).length) body.append(el('div', 'tvs__label', L('Entrée')), inputs);
        const tune = el('button', 'tvs__tune', L('Régler'));
        tune.type = 'button';
        tune.addEventListener('click', () => { body.replaceChildren(settingsForm(st)); });
        body.append(tune);
    }

    // Relu toutes les 10 s tant que la section est à l'écran (l'état bouge aussi par la vraie télécommande).
    const tick = () => {
        if (!section.isConnected) { clearInterval(timer); return; }
        if (document.visibilityState === 'visible') refresh();
    };
    refresh();
    timer = setInterval(tick, 10000);
    return section;
}
