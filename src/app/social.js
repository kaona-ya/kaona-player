// Collaborative playlists & 2-user « Blend » (Chantier C10).
// - Collaborative playlists: per-playlist collab state, invite codes,
//   portable share tokens, and per-track contributor badges (`@handle`).
// - Blend: computes musical affinity % (`computeBlendAffinity`), common
//   artists/tracks, and builds an interleaved 2-person playlist with
//   contributor badges (`@moi`, `@ami`, `♥`). Started only from someone's
//   profile (startBlend, 20 Nov.), his side read from his Last.fm; #/blend
//   lists the Blends kept on this device, each one can be removed.

import { h, art } from './dom.js';
import { t as tr } from './i18n.js';
import { icon } from './icons.js';

export const COLLAB_SETTINGS_KEY = 'social:collab-playlists';
export const BLENDS_SETTINGS_KEY = 'social:blends';

const fold = (s) => String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const trackSig = (t) => `${fold(t && t.artist)}|${fold(t && t.title)}`;

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateInviteCode(len = 8) {
    let out = '';
    for (let i = 0; i < len; i++) {
        out += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
    }
    return out.slice(0, 4) + '-' + out.slice(4);
}

/// Computes musical affinity (0..100 %), common artists, common tracks, and
/// an interleaved merged track list with contributor metadata.
export function computeBlendAffinity(myTracks = [], friendTracks = [], { myHandle = 'moi', friendHandle = 'ami', maxTracks = 40 } = {}) {
    const cleanMy = (myTracks || []).filter((t) => t && t.title && t.artist);
    const cleanFriend = (friendTracks || []).filter((t) => t && t.title && t.artist);
    if (!cleanMy.length || !cleanFriend.length) {
        return {
            affinityPct: 0,
            commonArtists: [],
            commonTracks: [],
            mergedTracks: [],
        };
    }

    const myArtists = new Map();
    for (const t of cleanMy) {
        const k = fold(t.artist);
        if (k && !myArtists.has(k)) myArtists.set(k, t.artist);
    }
    const friendArtists = new Map();
    for (const t of cleanFriend) {
        const k = fold(t.artist);
        if (k && !friendArtists.has(k)) friendArtists.set(k, t.artist);
    }

    const commonArtists = [];
    for (const [k, name] of myArtists) {
        if (friendArtists.has(k)) commonArtists.push(name);
    }

    const myBySig = new Map();
    for (const t of cleanMy) myBySig.set(trackSig(t), t);
    const friendBySig = new Map();
    for (const t of cleanFriend) friendBySig.set(trackSig(t), t);

    const commonTracks = [];
    for (const [sig, t] of myBySig) {
        if (friendBySig.has(sig)) commonTracks.push(t);
    }

    const minArtists = Math.max(1, Math.min(myArtists.size, friendArtists.size));
    const minTracks = Math.max(1, Math.min(myBySig.size, friendBySig.size));
    const artistRatio = Math.min(1, commonArtists.length / minArtists);
    const trackRatio = Math.min(1, commonTracks.length / minTracks);

    // Weighted affinity: artist overlap drives 65%, exact track overlap 35%,
    // with a gentle curve so 25% shared artists already reads ~55% affinity.
    const rawScore = Math.pow(artistRatio, 0.72) * 0.68 + Math.pow(trackRatio, 0.75) * 0.32;
    const affinityPct = Math.max(
        commonArtists.length > 0 ? 18 : 5,
        Math.min(99, Math.round(rawScore * 100))
    );

    // Build interleaved merged playlist: common tracks first, then alternating my / friend
    const seen = new Set();
    const mergedTracks = [];
    const pushTrack = (t, contributor, shared = false) => {
        const sig = trackSig(t);
        if (!sig || seen.has(sig) || mergedTracks.length >= maxTracks) return;
        seen.add(sig);
        mergedTracks.push({
            ...t,
            blendContributor: contributor,
            blendShared: !!shared,
        });
    };

    const maxLen = Math.max(cleanMy.length, cleanFriend.length);
    for (let i = 0; i < maxLen && mergedTracks.length < maxTracks; i++) {
        if (i < cleanMy.length) {
            const m = cleanMy[i];
            const isShared = friendBySig.has(trackSig(m));
            pushTrack(m, isShared ? `${myHandle} + ${friendHandle}` : myHandle, isShared);
        }
        if (i < cleanFriend.length) {
            const f = cleanFriend[i];
            const isShared = myBySig.has(trackSig(f));
            pushTrack(f, isShared ? `${myHandle} + ${friendHandle}` : friendHandle, isShared);
        }
    }

    return {
        affinityPct,
        commonArtists,
        commonTracks,
        mergedTracks,
    };
}

/// Encodes a portable Blend or Collaborative Playlist capsule as a compact string.
export function encodeSocialCapsule(payload) {
    const json = JSON.stringify(payload);
    if (typeof btoa === 'function') {
        const b64 = btoa(unescape(encodeURIComponent(json)))
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
        return 'KAONA-BLEND:' + b64;
    }
    return 'KAONA-BLEND:' + Buffer.from(json, 'utf8').toString('base64url');
}

/// Decodes a portable Blend or Collaborative Playlist capsule.
export function decodeSocialCapsule(str) {
    const raw = String(str || '').trim().replace(/^KAONA-(?:BLEND|COLLAB):/i, '');
    if (!raw) return null;
    try {
        let json;
        if (typeof atob === 'function') {
            const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
            const pad = b64 + '==='.slice((b64.length + 3) % 4);
            json = decodeURIComponent(escape(atob(pad)));
        } else {
            json = Buffer.from(raw, 'base64url').toString('utf8');
        }
        const obj = JSON.parse(json);
        return obj && typeof obj === 'object' ? obj : null;
    } catch {
        return null;
    }
}

// ----- Collaborative Playlist Metadata Store --------------------------------

export async function getCollabPlaylistMeta(db, playlistId) {
    if (!db || !playlistId) return null;
    const all = (await db.settings.get(COLLAB_SETTINGS_KEY, {})) || {};
    return all[playlistId] || null;
}

export async function setCollabPlaylistMeta(db, playlistId, meta) {
    if (!db || !playlistId) return null;
    const all = (await db.settings.get(COLLAB_SETTINGS_KEY, {})) || {};
    if (!meta) delete all[playlistId];
    else all[playlistId] = { ...meta, updatedAt: Date.now() };
    await db.settings.set(COLLAB_SETTINGS_KEY, all);
    return all[playlistId] || null;
}

/// Opens the Collaborative Playlist dialog from `viewPlaylist`.
export async function openCollabPlaylistModal({ playlistId, playlistTitle, tracks = [], db, library, kaona, toast, rerender }) {
    const me = (kaona && typeof kaona.me === 'function' && kaona.me()) || null;
    const myHandle = (me && me.handle) || 'moi';
    let meta = (await getCollabPlaylistMeta(db, playlistId)) || {
        enabled: false,
        inviteCode: generateInviteCode(),
        owner: myHandle,
        contributors: [myHandle],
        addedBy: {}, // trackId -> handle
    };

    document.querySelectorAll('dialog.collab-modal').forEach((d) => d.remove());
    const dlg = h('dialog', { class: 'collab-modal', 'aria-label': tr('views.collab.heading') });
    const close = () => {
        try { dlg.close(); } catch { /* already closed */ }
        dlg.remove();
    };

    const capsule = encodeSocialCapsule({
        kind: 'collab',
        playlistId,
        title: playlistTitle,
        inviteCode: meta.inviteCode,
        owner: meta.owner || myHandle,
        tracks: tracks.slice(0, 50).map((t) => ({
            title: t.title,
            artist: t.artist,
            album: t.album || '',
            durationMs: t.durationMs || 0,
            addedBy: (meta.addedBy && meta.addedBy[t.id]) || myHandle,
        })),
    });

    const friendInput = h('input', {
        type: 'text',
        class: 'input collab__input',
        placeholder: tr('views.social.collabFriendPlaceholder'),
    });
    const importInput = h('input', {
        type: 'text',
        class: 'input collab__input',
        placeholder: tr('views.social.collabImportPlaceholder'),
    });

    // Laid out in light glass (Lucas, 20 Nov.: « le popup est brouillon »): its name and the switch, then, on,
    // three parts each with its small heading: the invitation, who takes part, a friend's songs merged in.
    // Its look in playlist-glass.css (`.collab-modal`, `.collab__…`); nothing dimmed behind.
    const section = (title, ...kids) => h('section', { class: 'collab__part' }, h('h3', { class: 'collab__label' }, title), ...kids);
    const copyCapsule = async () => {
        try {
            await navigator.clipboard.writeText(capsule);
            if (toast) toast(tr('views.social.collabCopied'));
        } catch {
            if (toast) toast(meta.inviteCode);
        }
    };
    const addFriend = async () => {
        const handle = friendInput.value.trim().replace(/^@/, '');
        if (!handle) return;
        if (!meta.contributors.includes(handle)) meta.contributors.push(handle);
        friendInput.value = '';
        await setCollabPlaylistMeta(db, playlistId, meta);
        paint();
        if (rerender) rerender();
    };
    const mergeFriend = async () => {
        const decoded = decodeSocialCapsule(importInput.value);
        if (!decoded || !Array.isArray(decoded.tracks)) {
            if (toast) toast(tr('views.social.collabInvalidCapsule'));
            return;
        }
        const sender = String(decoded.owner || 'ami').replace(/^@/, '');
        if (!meta.contributors.includes(sender)) meta.contributors.push(sender);
        const newIds = [];
        for (const item of decoded.tracks) {
            if (!library || typeof library.namedTrack !== 'function') continue;
            const nt = library.namedTrack(item);
            if (nt && nt.id) {
                newIds.push(nt.id);
                meta.addedBy[nt.id] = item.addedBy || sender;
            }
        }
        if (newIds.length && library && typeof library.addToPlaylist === 'function') {
            await library.addToPlaylist(playlistId, newIds);
        }
        await setCollabPlaylistMeta(db, playlistId, meta);
        importInput.value = '';
        if (toast) toast(tr('views.social.collabImported', { n: newIds.length, user: '@' + sender }));
        close();
        if (rerender) rerender();
    };
    friendInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addFriend(); } };
    importInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); mergeFriend(); } };

    function paint() {
        dlg.replaceChildren(
            h('header', { class: 'collab__head' },
                h('div', { class: 'collab__titles' },
                    h('div', { class: 'collab__title' }, tr('views.collab.heading')),
                    h('div', { class: 'collab__sub' }, playlistTitle)),
                h('button', { type: 'button', class: 'collab__close', 'aria-label': tr('common.close'), title: tr('common.close'), onclick: close }, icon('close', { size: 16 }))),
            h('label', { class: 'collab__switch' },
                h('span', { class: 'collab__switchtxt' },
                    h('span', null, tr('views.collab.enable')),
                    h('small', null, tr('views.collab.enableSub'))),
                h('input', {
                    type: 'checkbox',
                    role: 'switch',
                    class: 'collab__toggle',
                    checked: meta.enabled ? true : null,
                    onchange: async (e) => {
                        meta.enabled = e.target.checked;
                        if (meta.enabled) {
                            for (const t of tracks) {
                                if (!meta.addedBy[t.id]) meta.addedBy[t.id] = myHandle;
                            }
                        }
                        await setCollabPlaylistMeta(db, playlistId, meta);
                        paint();
                        if (rerender) rerender();
                    },
                })),
            ...(meta.enabled ? [h('div', { class: 'collab__parts' },
                section(tr('views.collab.invite'),
                    h('div', { class: 'collab__row' },
                        h('code', { class: 'collab__code', title: tr('views.social.collabCodeLabel') }, meta.inviteCode),
                        h('button', { type: 'button', class: 'collab__btn', onclick: copyCapsule }, tr('views.social.collabCopyCapsule')))),
                section(tr('views.social.collabContributors'),
                    h('div', { class: 'collab__people' },
                        ...(meta.contributors || [myHandle]).map((c) => h('span', { class: 'collab__chip' }, '@' + String(c).replace(/^@/, '')))),
                    h('div', { class: 'collab__row' },
                        friendInput,
                        h('button', { type: 'button', class: 'collab__btn', onclick: addFriend }, tr('views.social.collabAddContributor')))),
                section(tr('views.collab.merge'),
                    h('div', { class: 'collab__row' },
                        importInput,
                        h('button', { type: 'button', class: 'collab__btn collab__btn--accent', onclick: mergeFriend }, tr('views.social.collabImportBtn')))))] : []));
    }

    paint();
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
}

// ----- 2-User « Blend » (#/blend) -------------------------------------------
// Lucas, 20 Nov.: a Blend made by accident (the side bar's « Blend » opened on a Last.fm stranger, « 0 %
// d'affinité », and could not be removed). Now a Blend only starts from someone's profile (the « Blend »
// button of a Kaona profile, or of a Last.fm friend's page in the Hub: startBlend), and #/blend lists the
// ones kept on this device, each with its members and « Supprimer le blend ». #/blend?id=<id>: one of them.
// The friend's side is his Last.fm (kaona-api GET /v1/lastfm/user: his top songs of six months and his
// latest scrobbles), read again by « Actualiser ».

async function collectMyTopTracks(library) {
    const out = [];
    const seen = new Set();
    const push = (t) => {
        if (!t || !t.title || !t.artist) return;
        const k = trackSig(t);
        if (seen.has(k)) return;
        seen.add(k);
        out.push(t);
    };
    if (library && typeof library.likedTracks === 'function') {
        for (const t of library.likedTracks().slice(0, 30)) push(t);
    }
    if (library && typeof library.recentPlays === 'function') {
        const rec = await library.recentPlays(200).catch(() => []);
        for (const r of rec) if (r && r.track) push(r.track);
    }
    if (out.length < 15 && library && typeof library.allLocalTracks === 'function') {
        for (const t of library.allLocalTracks().slice(0, 30)) push(t);
    }
    if (out.length < 15 && library && typeof library.knownServerTracks === 'function') {
        for (const t of library.knownServerTracks().slice(0, 30)) push(t);
    }
    return out.slice(0, 40);
}

/** The Blends kept on this device, newest first. */
export async function loadBlends(db) {
    const list = (db ? await db.settings.get(BLENDS_SETTINGS_KEY, []) : []) || [];
    return Array.isArray(list) ? list.filter((b) => b && b.id) : [];
}
async function saveBlends(db, list) {
    if (db) await db.settings.set(BLENDS_SETTINGS_KEY, list.slice(0, 12));
}
/** « Supprimer le blend »: gone from this device (a playlist saved from it stays, a playlist like any other). */
export async function deleteBlend(db, id) {
    const list = await loadBlends(db);
    await saveBlends(db, list.filter((b) => b.id !== id));
}

/** A Blend's id for a friend: one per person. */
export const blendIdOf = (friend) => 'blend:' + (friend.kind === 'lastfm' ? 'lf:' : 'k:') + String(friend.handle || friend.lastfm || '').toLowerCase();
export const blendRoute = (id) => '/blend?id=' + encodeURIComponent(id);

// His side of a Blend, from Last.fm: his top songs of six months, then his latest scrobbles.
async function friendTracksOf(kaona, lastfmName) {
    if (!lastfmName || !kaona || typeof kaona.lastfmUser !== 'function') return [];
    const r = await kaona.lastfmUser(lastfmName);
    const seen = new Set();
    const out = [];
    for (const x of [...((r && r.tracks) || []), ...((r && r.recent) || [])]) {
        const t = { title: x.title, artist: x.artist, album: x.album || '', cover: x.cover || '' };
        const k = trackSig(t);
        if (!t.title || !t.artist || seen.has(k)) continue;
        seen.add(k);
        out.push(t);
    }
    return out.slice(0, 40);
}

/**
 * A Blend with someone, started from his profile. `friend`: { kind: 'kaona' | 'lastfm', handle (his Kaona @,
 * or his Last.fm name), name, avatar, lastfm (the Last.fm name his songs are read from) }. Kept on this
 * device (social:blends), then opened. Nothing to read on his side: said, and nothing kept.
 */
export async function startBlend({ db, kaona, toast, go }, friend) {
    if (!friend || !(friend.handle || friend.lastfm)) return null;
    const label = friend.name || friend.handle || friend.lastfm;
    let friendTracks = [];
    try { friendTracks = await friendTracksOf(kaona, friend.lastfm); } catch { friendTracks = []; }
    if (!friendTracks.length) { if (toast) toast(tr('blend.noTracks', { name: label })); return null; }
    const id = blendIdOf(friend);
    const blend = {
        id, kind: friend.kind === 'lastfm' ? 'lastfm' : 'kaona',
        friendHandle: friend.handle || friend.lastfm, name: friend.name || '', avatar: friend.avatar || '', lastfm: friend.lastfm || '',
        friendTracks, createdAt: Date.now(),
    };
    const list = await loadBlends(db);
    await saveBlends(db, [blend, ...list.filter((b) => b.id !== id)]);
    if (go) go(blendRoute(id));
    return blend;
}

// The page's CSS, only in a browser (the checks read this file under Node).
let cssAsked = false;
function blendCss() {
    if (cssAsked || typeof document === 'undefined') return null;
    cssAsked = true;
    return import('./blend.css').catch(() => {});
}

const blendIdFromHash = () => {
    try { return new URLSearchParams((typeof location !== 'undefined' ? location.hash : '').split('?')[1] || '').get('id') || ''; } catch { return ''; }
};
const friendLabel = (b) => b.name || (b.kind === 'lastfm' ? b.friendHandle : '@' + String(b.friendHandle || '').replace(/^@/, ''));
const friendRoute = (b) => (b.kind === 'lastfm' ? '/lastfm/' + encodeURIComponent(b.friendHandle) : b.kind === 'kaona' ? '/u/' + encodeURIComponent(b.friendHandle) : '');
const initial = (s) => (String(s || '?').replace(/^@/, '').charAt(0) || '?').toUpperCase();
function orb(cls, avatar, label) {
    return h('span', { class: 'bl-orb ' + cls, 'aria-hidden': 'true' }, avatar ? h('img', { src: avatar, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' }) : initial(label));
}

export async function viewBlend({ library, player, kaona, db, toast, go, trackRows, rerender = null, blendId = '' }) {
    await blendCss();
    const me = (kaona && typeof kaona.me === 'function' && kaona.me()) || null;
    const myHandle = (me && me.handle) || 'moi';
    let myAvatar = '';
    try { myAvatar = localStorage.getItem('kaona:profileAvatar') || ''; } catch { /* no storage */ }
    const id = blendId || blendIdFromHash();
    let blends = await loadBlends(db);
    const pageEl = h('div', { class: 'page page--blend bl' });

    // ----- the list: every Blend kept here, each one to open or remove -----
    async function remove(b) {
        const { askConfirm } = await import('./dialog.js');
        if (!(await askConfirm(tr('blend.deleteAsk', { name: friendLabel(b) }), { ok: tr('blend.delete'), danger: true, light: true }))) return false;
        await deleteBlend(db, b.id);
        blends = blends.filter((x) => x.id !== b.id);
        if (toast) toast(tr('blend.deleted'));
        return true;
    }
    // Gone: the screens kept for Back (the Blend's own, a profile's « Ouvrir le Blend ») are made again.
    const forgetKept = () => { if (typeof rerender === 'function') rerender(); };
    if (!id) {
        const myTracks = await collectMyTopTracks(library);
        const paintList = () => pageEl.replaceChildren(
            h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, tr('blend.listTitle')), h('p', { class: 'muted' }, tr('blend.listSub'))),
            blends.length ? h('div', { class: 'bl-list' }, ...blends.map((b) => {
                const pct = computeBlendAffinity(myTracks, b.friendTracks, { myHandle, friendHandle: b.friendHandle }).affinityPct;
                return h('div', { class: 'bl-item' },
                    h('button', { type: 'button', class: 'bl-item__main', onclick: () => go(blendRoute(b.id)) },
                        h('span', { class: 'bl-orbs bl-orbs--sm' }, orb('bl-orb--me', myAvatar, myHandle), orb('bl-orb--friend', b.avatar, friendLabel(b))),
                        h('span', { class: 'bl-item__t' }, `${myHandle} + ${friendLabel(b)}`, h('small', null, tr('blend.affinity', { n: pct })))),
                    h('button', { type: 'button', class: 'bl-btn bl-btn--quiet', onclick: async () => { if (await remove(b)) { paintList(); forgetKept(); } } }, tr('blend.delete')));
            })) : h('div', { class: 'bl-empty' },
                h('p', null, tr('blend.none')),
                h('button', { type: 'button', class: 'bl-btn', onclick: () => go('/profile?tab=friends') }, tr('friends.find'))));
        paintList();
        return pageEl;
    }

    // ----- one Blend: its members, its songs, its tools -----
    let active = blends.find((b) => b.id === id) || null;
    if (!active) {
        pageEl.replaceChildren(h('div', { class: 'bl-empty' }, h('p', null, tr('blend.gone')),
            h('button', { type: 'button', class: 'bl-btn', onclick: () => go('/blend') }, tr('blend.listTitle'))));
        return pageEl;
    }
    const myTracks = await collectMyTopTracks(library);

    function toPlayable(item) {
        if (item.id && library && typeof library.getTrackSync === 'function') {
            const found = library.getTrackSync(item.id);
            if (found) return { ...found, blendContributor: item.blendContributor, blendShared: item.blendShared };
        }
        if (library && typeof library.namedTrack === 'function') {
            const nt = library.namedTrack(item);
            if (nt) return { ...nt, blendContributor: item.blendContributor, blendShared: item.blendShared };
        }
        return item;
    }

    function paint() {
        const friend = friendLabel(active);
        const title = `Blend · ${myHandle} + ${friend}`;
        const result = computeBlendAffinity(myTracks, active.friendTracks, { myHandle, friendHandle: active.friendHandle });
        const playable = result.mergedTracks.map(toPlayable).filter((t) => t && t.id);
        const route = friendRoute(active);
        const member = (avatar, label, sub, onclick) => h(onclick ? 'button' : 'div', { type: onclick ? 'button' : null, class: 'bl-member', onclick },
            orb('', avatar, label), h('span', { class: 'bl-member__t' }, label, h('small', null, sub)));
        pageEl.replaceChildren(
            h('div', { class: 'bl-hero' },
                h('div', { class: 'bl-orbs' }, orb('bl-orb--me', myAvatar, myHandle), orb('bl-orb--friend', active.avatar, friend)),
                h('div', { class: 'bl-hero__txt' },
                    h('div', { class: 'bl-kind' }, 'Blend'),
                    h('h1', { class: 'bl-title' }, `${myHandle} + ${friend}`),
                    h('div', { class: 'bl-affinity' }, h('b', null, result.affinityPct + ' %'), ' ', tr('views.social.blendAffinityLabel')),
                    result.commonArtists.length ? h('p', { class: 'bl-common muted' }, tr('views.social.blendCommonArtists', { artists: result.commonArtists.slice(0, 6).join(', ') })) : null,
                    h('div', { class: 'bl-acts' },
                        h('button', { type: 'button', class: 'bl-btn bl-btn--accent', disabled: !player || !playable.length, onclick: () => {
                            const ids = playable.map((t) => { if (library && library.armNamed) library.armNamed(t.id); return t.id; });
                            player.playTracks(ids, 0, 'blend:' + active.friendHandle, title);
                        } }, icon('play', { size: 15 }), tr('views.play')),
                        h('button', { type: 'button', class: 'bl-btn', disabled: !library || !playable.length, onclick: async () => {
                            const pl = await library.createPlaylist(title);
                            await library.addToPlaylist(pl.id, playable.map((t) => t.id));
                            const addedBy = {};
                            for (const t of playable) addedBy[t.id] = t.blendContributor || myHandle;
                            await setCollabPlaylistMeta(db, pl.id, { enabled: true, inviteCode: generateInviteCode(), owner: myHandle, contributors: [myHandle, active.friendHandle], addedBy });
                            if (toast) toast(tr('views.social.blendSavedPlaylist', { title }));
                            if (go) go('/playlist/' + encodeURIComponent(pl.id));
                        } }, '+ ' + tr('views.social.blendSavePlaylist')),
                        active.lastfm ? h('button', { type: 'button', class: 'bl-btn bl-btn--quiet', onclick: async (e) => {
                            e.currentTarget.disabled = true;
                            try {
                                const fresh = await friendTracksOf(kaona, active.lastfm);
                                // Removed meanwhile (another screen): not made again.
                                const kept = await loadBlends(db);
                                if (fresh.length && kept.some((b) => b.id === active.id)) {
                                    active = { ...active, friendTracks: fresh, updatedAt: Date.now() };
                                    blends = [active, ...kept.filter((b) => b.id !== active.id)];
                                    await saveBlends(db, blends);
                                }
                            } catch (err) { if (toast) toast(err.message || String(err)); }
                            paint();
                        } }, tr('blend.refresh')) : null))),
            h('section', { class: 'section bl-sec' }, h('h2', { class: 'section__title' }, tr('blend.members')),
                h('div', { class: 'bl-members' },
                    member(myAvatar, myHandle, tr('blend.you'), go ? () => go('/profile') : null),
                    member(active.avatar, friend, active.kind === 'lastfm' ? 'Last.fm · ' + active.friendHandle : active.kind === 'kaona' ? '@' + active.friendHandle : tr('blend.byCode'), route && go ? () => go(route) : null)),
                h('div', { class: 'bl-leave' },
                    h('button', { type: 'button', class: 'bl-btn bl-btn--danger', onclick: async () => { if (await remove(active)) { go('/blend'); forgetKept(); } } }, tr('blend.delete')),
                    h('span', { class: 'muted' }, tr('blend.deleteSub')))),
            playable.length && trackRows
                ? h('section', { class: 'section bl-sec' }, h('h2', { class: 'section__title' }, tr('common.trackCount', { n: playable.length })),
                    trackRows({
                        tracks: playable, ctx: { key: 'blend:' + active.friendHandle, title }, library, player, toast, covers: true,
                        extra: (track) => h('span', { class: 'collab-badge' + (track.blendShared ? ' collab-badge--shared' : ''), title: track.blendContributor || '' },
                            track.blendShared ? '♥ ' + track.blendContributor : '@' + String(track.blendContributor || myHandle).replace(/^@/, '')),
                    }))
                : h('p', { class: 'muted' }, tr('blend.noTracks', { name: friend })));
    }

    paint();
    return pageEl;
}
