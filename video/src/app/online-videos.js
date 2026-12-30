// « Vidéos en ligne » (lot 5, Lucas 22-23 nov.) : YouTube et Twitch dans Kaolu Player, par leurs lecteurs officiels
// intégrés seulement. Jamais de téléchargement, d'extraction ni de yt-dlp (CLAUDE.md de kaona-app, et les conditions
// de YouTube) : un lien collé ou une recherche (YouTube Data API, la clé reste sur kaona-api), une file d'attente, des
// favoris. Le lecteur reste visible (au moins 200 × 200) et s'arrête dès qu'on quitte la page (il est retiré).
// Construit à la main (createElement), comme towatch-video.js ; son CSS est dans online-videos.css.
import { icon } from './icons.js';
import { L } from './i18n.js';

const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
};

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const TW_NAME = /^[A-Za-z0-9_]{3,25}$/;

/**
 * Ce qu'un texte collé désigne : { kind: 'youtube', id } | { kind: 'youtube-list', list } | { kind: 'twitch', channel }
 * | { kind: 'twitch-video', id } | null. Seulement des identifiants : l'adresse jouée est refaite à partir d'eux.
 */
export function parseOnlineLink(text) {
    const s = String(text || '').trim();
    if (!s) return null;
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '').toLowerCase();
    if (host === 'youtu.be') {
        const id = u.pathname.slice(1).split('/')[0];
        return YT_ID.test(id) ? { kind: 'youtube', id } : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        const v = u.searchParams.get('v');
        if (v && YT_ID.test(v)) return { kind: 'youtube', id: v };
        const m = /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
        if (m) return { kind: 'youtube', id: m[1] };
        const list = u.searchParams.get('list');
        if (list && /^[A-Za-z0-9_-]{10,64}$/.test(list)) return { kind: 'youtube-list', list };
        return null;
    }
    if (host === 'twitch.tv' || host === 'player.twitch.tv') {
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts[0] === 'videos' && /^\d{4,15}$/.test(parts[1] || '')) return { kind: 'twitch-video', id: parts[1] };
        const ch = u.searchParams.get('channel') || parts[0];
        if (ch && TW_NAME.test(ch) && !['directory', 'videos', 'p', 'settings'].includes(ch.toLowerCase())) return { kind: 'twitch', channel: ch.toLowerCase() };
    }
    return null;
}

/** L'adresse du lecteur officiel pour un élément ; `parent` : le domaine de la page (Twitch l'exige). */
export function embedUrl(item, parent = 'localhost') {
    if (!item) return '';
    if (item.kind === 'youtube' && YT_ID.test(item.id)) return `https://www.youtube-nocookie.com/embed/${item.id}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1`;
    if (item.kind === 'youtube-list') return `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(item.list)}&autoplay=1&rel=0&enablejsapi=1`;
    const p = encodeURIComponent(parent);
    if (item.kind === 'twitch' && TW_NAME.test(item.channel)) return `https://player.twitch.tv/?channel=${encodeURIComponent(item.channel)}&parent=${p}&autoplay=true`;
    if (item.kind === 'twitch-video') return `https://player.twitch.tv/?video=v${encodeURIComponent(item.id)}&parent=${p}&autoplay=true`;
    return '';
}

/** La clé d'un élément (favoris, file). */
export const itemKey = (it) => (it ? `${it.kind}:${it.id || it.list || it.channel || ''}` : '');

const labelOf = (it) => it.title || (it.kind === 'twitch' ? `Twitch · ${it.channel}` : it.kind === 'twitch-video' ? L('Twitch · vidéo {id}', { id: it.id }) : it.kind === 'youtube-list' ? L('Playlist YouTube') : `YouTube · ${it.id}`);
const thumbOf = (it) => (it.kind === 'youtube' ? `https://i.ytimg.com/vi/${it.id}/mqdefault.jpg` : '');

/**
 * La page. `store` : { get(key, d), set(key, v) } (db.settings) ; `search(q)` : la recherche YouTube de kaona-api
 * (→ { videos: [{ videoId, title, channel }] }) ou null ; `toast(msg)`.
 */
export function onlineVideosPage({ store, search = null, toast = () => {} }) {
    const page = el('div', 'page kvonline');
    const head = el('div', 'page__head');
    head.append(el('h1', 'page__title', L('Vidéos en ligne')));
    page.append(head);
    page.append(el('p', 'kvonline__intro', L('YouTube et Twitch par leurs lecteurs officiels : collez un lien (vidéo, chaîne en direct, playlist) ou cherchez sur YouTube. Rien n’est téléchargé.')));

    const form = el('form', 'kvonline__form');
    const input = el('input', 'search-input kvonline__input');
    input.type = 'search';
    input.placeholder = L('Lien YouTube ou Twitch, ou des mots à chercher sur YouTube');
    const go = el('button', 'btn btn--primary', L('Lire'));
    go.type = 'submit';
    const add = el('button', 'btn', L('Ajouter à la file'));
    add.type = 'button';
    form.append(input, go, add);
    page.append(form);

    const stage = el('div', 'kvonline__stage');
    const stageEmpty = el('div', 'kvonline__empty', L('Rien en lecture.'));
    stage.append(stageEmpty);
    const nowBar = el('div', 'kvonline__now');
    page.append(stage, nowBar);

    const results = el('div', 'kvonline__results');
    page.append(results);

    const cols = el('div', 'kvonline__cols');
    const queueBox = el('section', 'kvonline__box');
    const favBox = el('section', 'kvonline__box');
    cols.append(queueBox, favBox);
    page.append(cols);

    let queue = [];
    let favs = [];
    let current = null;
    let frame = null;

    const save = () => { store.set('online:queue', queue).catch(() => {}); store.set('online:favs', favs).catch(() => {}); };
    const isFav = (it) => favs.some((f) => itemKey(f) === itemKey(it));

    function row(it, actions) {
        const r = el('div', 'kvonline__row');
        const t = thumbOf(it);
        if (t) { const img = el('img', 'kvonline__thumb'); img.src = t; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; r.append(img); }
        else {
            const none = el('span', 'kvonline__thumb kvonline__thumb--none', it.kind.startsWith('twitch') ? 'Twitch' : null);
            if (!it.kind.startsWith('twitch')) none.append(icon('play', { size: 18 }));
            r.append(none);
        }
        const txt = el('div', 'kvonline__txt');
        txt.append(el('b', null, labelOf(it)), el('span', null, it.channelName || (it.kind.startsWith('twitch') ? 'Twitch' : 'YouTube')));
        r.append(txt);
        const btns = el('div', 'kvonline__btns');
        for (const [label, fn, title] of actions) {
            // `label` : un mot, ou l'icône d'un bouton que `title` nomme.
            const drawn = title ? icon(label, { size: 14 }) : null;
            const b = el('button', 'kvonline__btn' + (drawn ? ' kvonline__btn--ico' : ''), drawn ? null : label);
            b.type = 'button';
            if (drawn) { b.append(drawn); b.title = title; b.setAttribute('aria-label', title); }
            b.addEventListener('click', fn);
            btns.append(b);
        }
        r.append(btns);
        return r;
    }

    function paintLists() {
        queueBox.replaceChildren(el('h2', 'section__title', L('File d’attente') + (queue.length ? ` (${queue.length})` : '')));
        if (!queue.length) queueBox.append(el('p', 'kvonline__dim', L('Vide. « Ajouter à la file » met une vidéo à la suite.')));
        queue.forEach((it, i) => queueBox.append(row(it, [
            [L('Lire'), () => { queue.splice(i, 1); save(); play(it); }],
            ['close', () => { queue.splice(i, 1); save(); paintLists(); }, L('Retirer de la file')],
        ])));
        favBox.replaceChildren(el('h2', 'section__title', L('Favoris')));
        if (!favs.length) favBox.append(el('p', 'kvonline__dim', L('Aucun favori. L’étoile sous le lecteur en ajoute un.')));
        favs.forEach((it, i) => favBox.append(row(it, [
            [L('Lire'), () => play(it)],
            ['plus', () => { queue.push(it); save(); paintLists(); toast(L('Ajouté à la file')); }, L('Ajouter à la file')],
            ['close', () => { favs.splice(i, 1); save(); paintLists(); paintNow(); }, L('Retirer des favoris')],
        ])));
    }

    function paintNow() {
        nowBar.replaceChildren();
        if (!current) return;
        nowBar.append(el('b', null, labelOf(current)));
        const star = el('button', 'kvonline__btn kvonline__btn--fav');
        star.type = 'button';
        star.classList.toggle('is-on', isFav(current));
        star.setAttribute('aria-pressed', String(isFav(current)));
        star.append(icon('star', { size: 14 }), L('Favori'));
        star.addEventListener('click', () => {
            if (isFav(current)) favs = favs.filter((f) => itemKey(f) !== itemKey(current));
            else favs.unshift({ ...current });
            favs = favs.slice(0, 200);
            save();
            paintNow();
            paintLists();
        });
        const next = el('button', 'kvonline__btn', queue.length ? L('Suivante') : L('Arrêter'));
        next.type = 'button';
        next.addEventListener('click', () => (queue.length ? playNext() : stop()));
        nowBar.append(star, next);
        // Twitch refuse son lecteur intégré dans une page qui n'est pas en HTTPS (l'app est servie en http://…) :
        // le lien vers Twitch reste toujours là.
        if (current.kind === 'twitch' || current.kind === 'twitch-video') {
            const a = el('a', 'kvonline__btn', L('Ouvrir sur Twitch'));
            a.append(icon('external', { size: 13 }));
            a.href = current.kind === 'twitch' ? `https://www.twitch.tv/${encodeURIComponent(current.channel)}` : `https://www.twitch.tv/videos/${encodeURIComponent(current.id)}`;
            a.target = '_blank';
            a.rel = 'noopener';
            nowBar.append(a);
        }
    }

    function stop() {
        if (frame) frame.remove();
        frame = null;
        current = null;
        stage.replaceChildren(stageEmpty);
        paintNow();
    }

    function play(it) {
        const url = embedUrl(it, location.hostname || 'localhost');
        if (!url) return toast(L('Ce lien ne peut pas être lu ici'));
        current = it;
        if (frame) frame.remove();
        frame = el('iframe', 'kvonline__frame');
        frame.src = url;
        frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
        frame.allowFullscreen = true;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.title = labelOf(it);
        // La fin d'une vidéo YouTube (son API de messages, sans script tiers) : la suivante de la file.
        frame.addEventListener('load', () => { try { frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*'); } catch { /* rien */ } });
        stage.replaceChildren(frame);
        paintNow();
    }
    function playNext() {
        const it = queue.shift();
        save();
        paintLists();
        if (it) play(it); else stop();
    }
    const onMessage = (e) => {
        if (!frame || e.source !== frame.contentWindow || !/youtube(-nocookie)?\.com$/.test(new URL(e.origin).hostname)) return;
        let d = null;
        try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
        const state = d && d.info && typeof d.info === 'object' ? d.info.playerState : d && d.event === 'onStateChange' ? d.info : undefined;
        if (state === 0 && queue.length) playNext();
    };
    window.addEventListener('message', onMessage);
    // La page quittée : le lecteur part avec elle (rien ne joue en fond), l'écouteur aussi.
    const gone = new MutationObserver(() => { if (!page.isConnected) { window.removeEventListener('message', onMessage); gone.disconnect(); if (frame) frame.remove(); } });
    setTimeout(() => { if (page.parentNode) gone.observe(document.body, { childList: true, subtree: true }); }, 0);

    async function searchYoutube(q) {
        if (!search) return toast(L('La recherche YouTube demande un Compte Kaolu Connecté'));
        results.replaceChildren(el('p', 'kvonline__dim', L('Recherche sur YouTube…')));
        try {
            const r = await search(q);
            const vids = ((r && r.videos) || []).filter((v) => v && YT_ID.test(v.videoId || v.id || ''));
            if (!vids.length) return results.replaceChildren(el('p', 'kvonline__dim', L('Rien trouvé.')));
            results.replaceChildren(el('h2', 'section__title', L('Sur YouTube')), ...vids.map((v) => {
                const it = { kind: 'youtube', id: v.videoId || v.id, title: v.title || '', channelName: v.channel || v.channelTitle || '' };
                return row(it, [
                    [L('Lire'), () => play(it)],
                    ['plus', () => { queue.push(it); save(); paintLists(); toast(L('Ajouté à la file')); }, L('Ajouter à la file')],
                ]);
            }));
        } catch (err) {
            results.replaceChildren(el('p', 'kvonline__dim', L('Recherche impossible : {e}', { e: (err && err.message) || err })));
        }
    }

    function submit(toQueue) {
        const text = input.value.trim();
        if (!text) return;
        const it = parseOnlineLink(text);
        if (it) {
            if (toQueue) { queue.push(it); save(); paintLists(); toast(L('Ajouté à la file')); }
            else play(it);
            input.value = '';
            return;
        }
        if (toQueue) return toast(L('Collez un lien YouTube ou Twitch pour l’ajouter à la file'));
        searchYoutube(text);
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });
    add.addEventListener('click', () => submit(true));

    (async () => {
        try { queue = ((await store.get('online:queue', [])) || []).filter((x) => x && x.kind).slice(0, 200); } catch { queue = []; }
        try { favs = ((await store.get('online:favs', [])) || []).filter((x) => x && x.kind).slice(0, 200); } catch { favs = []; }
        paintLists();
    })();
    paintLists();
    return page;
}
