// « Tes amis écoutent aussi » (Lucas, 22 Nov., lot 4): on an artist's page (views.js viewArtist, its right column),
// the Kaona members he follows and his Last.fm friends who listen to this artist, the most plays first, each with
// his favourite song of the artist (a click plays it, found by its name in his sources). A member opens his
// profile, a Last.fm friend his page (#/lastfm/<name>). Asked once the page shows (kaona-api GET
// /v1/artist-friends); what the server had no time to read yet (`partial`) is asked once more 6 s later. Nobody,
// no answer, a server without the route: the block stays hidden.

import { h } from './dom.js';
import { t } from './i18n.js';
import { askOnce, askedBy } from './ask-once.js';
import { stillImg } from './friends-panel.js';
import { joinArtistFriends } from './social-a-core.js';
import { personPicture, playByName, lastfmMark } from './social-a-ui.js';

const AGAIN_MS = 6000;
const KEEP_MS = 2 * 60 * 1000; // the page drawn again: the friends it had

/** The block (hidden until someone is in it). */
export function artistFriendsBlock({ artist, kaona, library = null, player = null, go = () => {} } = {}) {
    const box = h('section', { class: 'section sa-af', hidden: true });
    const me = kaona && typeof kaona.me === 'function' ? kaona.me() : null;
    const name = artist ? String(artist.name || '').trim() : '';
    if (!me || !name || typeof kaona.artistFriends !== 'function') return box;
    let friends = [];

    const paint = () => {
        box.hidden = !friends.length;
        if (!friends.length) { box.replaceChildren(); return; }
        box.replaceChildren(h('h2', { class: 'section__title' }, t('artistFriends.title')), h('div', { class: 'sa-af__list' }, friends.map(friendRow)));
    };
    function friendRow(f) {
        const open = () => go(f.kind === 'kaona' ? '/u/' + encodeURIComponent(f.handle) : '/lastfm/' + encodeURIComponent(f.name));
        const fav = f.track ? h('button', { type: 'button', class: 'sa-af__fav', title: t('friends.playIt'), disabled: !player,
            onclick: (e) => { e.stopPropagation(); playByName({ library, player }, { title: f.track.title, artist: name }, f.label, 'artist-friends'); } },
        t('artistFriends.fav', { title: f.track.title })) : null;
        return h('div', { class: 'sa-af__row', role: 'link', tabindex: '0', title: f.label,
            onclick: open, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); } },
        personPicture(f.image, f.label, { cls: 'sa-av sa-af__av', size: 80, still: f.kind === 'lastfm' ? stillImg : null }),
        h('span', { class: 'sa-af__txt' },
            h('span', { class: 'sa-af__name' }, h('span', { class: 'sa-af__n' }, f.label), f.kind === 'lastfm' ? lastfmMark() : null),
            h('span', { class: 'sa-af__plays' }, t('artistFriends.plays', { n: f.plays.toLocaleString() })),
            fav));
    }

    let first = null;
    const key = `friends:${askedBy(kaona)}:${name}`;
    const ask = (which) => askOnce(which, () => kaona.artistFriends(name), { keep: KEEP_MS }).promise;
    ask(key).then((r) => {
        first = (r && Array.isArray(r.friends)) ? r.friends : [];
        friends = joinArtistFriends(first);
        paint();
        // Some friends not read yet by the server (its time budget): asked once more, if the page is still open.
        if (r && r.partial) {
            setTimeout(() => {
                if (!box.isConnected) return;
                ask(key + ':again').then((again) => {
                    if (!box.isConnected || !again || !Array.isArray(again.friends)) return;
                    friends = joinArtistFriends(first, again.friends);
                    paint();
                }).catch(() => {});
            }, AGAIN_MS);
        }
    }).catch(() => {});
    return box;
}
