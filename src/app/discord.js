// Discord Rich Presence, frontend side: what plays goes to the Discord app
// (src-tauri/src/discord.rs) when the user turned it on and gave the id of
// the Discord application to show it under. Pauses clear the status; a new
// track, a seek or a resume send it again. Nothing leaves the computer: the
// Discord app on this machine is the only recipient.
//
// The relay: Discord's phone app shows no other app's activity, so while
// this computer plays nothing, what another device of the account plays
// (Kaona Connect: the iPhone, the Android) is shown from here instead, as
// long as Kaona and Discord run on this computer (setting discord:relay).

import { t, getLang } from './i18n.js';
import { SECRET_PARAMS } from './share-card.js';
import { services } from '../config/services.js';
import { strictTrack } from './spotify-strict.js';
import { withoutBrand } from '../config/brand.js';

// Discord shows the cover by fetching it from its own servers: only covers of
// public catalogues go (SoundCloud, Spotify, Deezer, Apple, Last.fm, YouTube,
// Cover Art Archive). A Jellyfin or Subsonic cover would give Discord the
// address of the user's own server, which it cannot reach anyway. Shared hosting domains (Fastly, Google) only
// by the names Kaona's covers use, Last.fm's and YouTube's; an address that carries a key or a token never goes,
// whatever its host.
const PUBLIC_COVERS = ['sndcdn.com', 'scdn.co', 'spotifycdn.com', 'dzcdn.net', 'deezer.com', 'mzstatic.com', 'ytimg.com', 'ggpht.com', 'coverartarchive.org', 'archive.org'];
const PUBLIC_COVER_HOSTS = ['lastfm.freetls.fastly.net', 'lh3.googleusercontent.com', 'yt3.googleusercontent.com'];
export function publicCover(url) {
    let u;
    try { u = new URL(String(url || '')); } catch { return null; }
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    for (const k of u.searchParams.keys()) if (SECRET_PARAMS.test(k)) return null;
    const host = u.hostname.toLowerCase();
    return PUBLIC_COVER_HOSTS.includes(host) || PUBLIC_COVERS.some((d) => host === d || host.endsWith('.' + d)) ? u.href : null;
}

/**
 * A song Spotify plays itself (service 'spotify': Kaona drives Spotify's player or its app) is already shown by
 * Discord's own Spotify link, if the account has it ("Écoute Spotify"): a second presence from Kaona made two
 * cards, with two different progress bars (Lucas, 29 Nov.). Kaona therefore keeps quiet for it, unless the
 * user asked for it (discord:spotify), for an account whose Spotify is not linked to Discord.
 */
export function spotifyShownBySpotify(td, spotifyToo = false) {
    return !!(td && td.service === 'spotify' && !spotifyToo);
}

// Shown when no public cover was found: Kaona's icon, from the build's configuration (none when not set up).
const kaonaIcon = () => services().icon;

export function createDiscordPresence({ platform, db, findCover = null }) {
    let enabled = false;
    let clientId = '';
    let lastSig = '';
    let lastSent = 0;
    let missed = false; // Discord did not take the last one (not open yet)
    let lastState = null;
    let relayOn = true;
    let spotifyToo = false; // also for the songs Spotify plays (discord:spotify)
    let remote = null; // { id, name, state, seenAt }: the other device playing, if any
    const shortName = (name) => withoutBrand(name).replace(/^mobile · iOS$/i, 'iPhone').replace(/^mobile · Android$/i, 'Android').replace(/^bureau · /i, '');
    const covers = new Map(); // track id → public cover, or null while it is looked for

    async function load() {
        enabled = !!(await db.settings.get('discord:on', false));
        clientId = String(await db.settings.get('discord:clientId', '') || '').trim();
        relayOn = (await db.settings.get('discord:relay', true)) !== false;
        spotifyToo = !!(await db.settings.get('discord:spotify', false));
        lastSig = '';
    }

    // The track's cover if Discord can fetch it, else one looked for in a
    // public catalogue (library.findPublicCover); meanwhile Kaona's icon.
    function coverOf(id, td) {
        const own = publicCover(td.cover);
        if (own) return own;
        if (covers.has(id)) return covers.get(id) || kaonaIcon();
        covers.set(id, null);
        if (typeof findCover === 'function') {
            Promise.resolve(findCover(td)).then((url) => {
                const ok = publicCover(url);
                if (!ok) return;
                covers.set(id, ok);
                // Still on that song: send it again with its cover.
                if ((lastState && lastState.track === id) || String(id).startsWith('remote:')) { lastSig = ''; lastSent = 0; update(lastState); }
            }, () => {});
        }
        return kaonaIcon();
    }

    function presenceOf(st) {
        const td = st && st.trackData;
        // Strict Spotify: what Spotify plays is shown by Spotify alone.
        if (!td || !st.playing || strictTrack(td) || spotifyShownBySpotify(td, spotifyToo)) return null;
        const now = Date.now();
        const start = now - Math.round((st.time || 0) * 1000);
        const end = st.duration > 0 ? start + Math.round(st.duration * 1000) : null;
        return {
            title: td.title || t('desktop.discord.untitled'),
            artist: td.artist || null,
            album: td.album || null,
            cover: coverOf(st.track, td),
            url: /^https:\/\//.test(td.permalink || td.pageUrl || '') ? (td.permalink || td.pageUrl) : null,
            button: t('desktop.discord.listen'),
            startMs: start,
            endMs: end,
        };
    }

    // Another device's song, as Connect reports it: its position moves on
    // from the report; past the song's end (and a minute more: the device
    // may have gone to sleep without saying so), it is shown no more.
    function remotePresence() {
        if (!relayOn || !remote) return null;
        const s = remote.state || {};
        const tr = s.track;
        if (!s.playing || !tr || !tr.title) return null;
        const pos = (s.positionMs || 0) + (remote.ageMs || 0) + (Date.now() - remote.seenAt);
        if (s.durationMs > 0 && pos > s.durationMs + 60000) return null;
        if (!(s.durationMs > 0) && pos > 15 * 60000) return null;
        const start = Date.now() - pos;
        const key = 'remote:' + (tr.ref || tr.artist + '|' + tr.title);
        return {
            title: tr.title,
            artist: tr.artist || null,
            album: [tr.album, t('desktop.discord.onDevice', { name: shortName(remote.name) })].filter(Boolean).join(' · '),
            cover: coverOf(key, { cover: tr.cover, title: tr.title, artist: tr.artist, album: tr.album }),
            url: null,
            startMs: start,
            endMs: s.durationMs > 0 ? start + s.durationMs : null,
            sig: `${key}|${remote.id}`,
        };
    }

    /// Connect's list of the other devices (app.js, desktop only).
    function relay(list, at) {
        const playing = (list || []).filter((d) => d.state && d.state.playing && d.state.track).sort((a, b) => (a.ageMs || 0) - (b.ageMs || 0))[0] || null;
        remote = playing ? { id: playing.id, name: playing.name, state: playing.state, ageMs: playing.ageMs || 0, seenAt: at || Date.now() } : null;
        update(lastState);
    }
    // A remote song that ends without news: cleared once a minute at most.
    setInterval(() => { if (remote && enabled) update(lastState); }, 60000);

    // Called on every player change; sends only what changed (track, play
    // state, or a jump of more than three seconds).
    function update(st) {
        if (!platform.desktop || typeof platform.setDiscordPresence !== 'function') return;
        if (!enabled || !clientId) {
            if (lastSig !== 'off') { lastSig = 'off'; platform.setDiscordPresence('', null).catch(() => {}); }
            return;
        }
        lastState = st;
        const local = presenceOf(st);
        // This computer first; else the device playing elsewhere (relay).
        const far = local ? null : remotePresence();
        const p = local || far;
        // (the language too: the button's label follows Réglages › Langue)
        const sig = local ? `${st.track}|play|${Math.round(local.startMs / 3000)}|${getLang()}` : far ? `${far.sig}|play|${Math.round(far.startMs / 3000)}|${getLang()}` : `${st && st.track}|pause`;
        // Unchanged: nothing to send, unless Discord was missing (tried again every 15 s).
        if (sig === lastSig && !(missed && Date.now() - lastSent > 15000)) return;
        if (Date.now() - lastSent < 1500 && local && lastSig.startsWith(`${st.track}|play`)) return; // seek bursts
        lastSig = sig;
        lastSent = Date.now();
        const send = p && p.sig ? { ...p, sig: undefined } : p;
        platform.setDiscordPresence(clientId, send).then((took) => { missed = !took; }, () => { missed = true; });
    }

    return { load, update, relay, get relayOn() { return relayOn; }, get spotifyToo() { return spotifyToo; }, get enabled() { return enabled; }, get clientId() { return clientId; } };
}
