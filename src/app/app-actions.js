// What a shortcut of the user's own can do (user-shortcuts.js, Réglages › Raccourcis › « Nouveau raccourci »): the
// player's keys, the pages, the application's tools. A shortcut keeps an action's id, never its name.

import { t } from './i18n.js';
import { handleYoutubeSeekKey, keyWords, stepVolume, volumeMemory } from './shortcuts-help.js';

/** The actions, in the order the list shows them: { id, group, name(), keys (its own keys already, or ''), run }.
 * `show()`: the music brought forward first, for what fills its window. */
export function appActions({ show = () => {}, getPlayer, library, go, toast, desktop = false, mac = false, lyrics = null, openMini = null, openPalette = null, openSettings = null, sleep = null, radio = null }) {
    const mod = mac ? '⌘' : keyWords().ctrl;
    const withPlayer = (fn) => () => { const p = getPlayer(); if (p) fn(p); };
    const page = (id, name, path, keys = '') => ({ id, group: 'pages', name, keys, run: () => go(path) });
    const play = (id, name, keys, fn) => ({ id, group: 'play', name, keys, run: withPlayer(fn) });
    return [
        play('toggle', () => t('shortcutsHelp.playPause'), t('shortcutsHelp.space'), (p) => p.toggle()),
        play('next', () => t('shortcutsHelp.next'), `${mod} + →`, (p) => p.next()),
        play('prev', () => t('shortcutsHelp.prev'), `${mod} + ←`, (p) => p.prev()),
        play('volUp', () => t('shortcuts.act.volUp'), `${mod} + ↑`, (p) => stepVolume(p, 0.1)),
        play('volDown', () => t('shortcuts.act.volDown'), `${mod} + ↓`, (p) => stepVolume(p, -0.1)),
        play('mute', () => t('shortcutsHelp.mute'), 'M', (p) => handleYoutubeSeekKey(p, 'm', { memory: volumeMemory })),
        play('shuffle', () => t('common.shuffle'), '', (p) => p.toggleShuffle()),
        play('repeat', () => t('shortcuts.act.repeat'), '', (p) => p.cycleRepeat()),
        play('like', () => t('desktop.tray.like'), '', (p) => {
            const id = p.state().track;
            const track = id ? library.getTrackSync(id) || (typeof p.getTrack === 'function' ? p.getTrack(id) : null) : null;
            toast(!track ? t('desktop.tray.nothing') : library.toggleLike(track.id) ? t('mobile.like.added') : t('mobile.like.removed'));
        }),
        lyrics ? play('lyrics', () => t('shortcutsHelp.lyrics'), 'L', () => lyrics()) : null,
        play('fullscreen', () => t('shortcutsHelp.nowPlaying'), '', (p) => { show(); if (p.isFullscreenOpen()) p.closeFullscreen(); else p.openFullscreen(); }),
        page('home', () => t('common.home'), '/home'),
        page('search', () => t('common.search'), '/search', '/'),
        page('discover', () => t('common.discover'), '/discover'),
        page('liked', () => t('common.liked'), '/liked'),
        page('playlists', () => t('common.playlists'), '/library?f=playlists'),
        page('albums', () => t('common.albums'), '/albums'),
        page('artists', () => t('common.artists'), '/artists'),
        page('live', () => t('live.tab'), '/live'),
        page('upcoming', () => t('upcoming.title'), '/upcoming'),
        page('stats', () => t('common.stats'), '/stats'),
        page('queue', () => t('commandPalette.queue'), '/queue'),
        openSettings ? { id: 'settings', group: 'app', name: () => t('common.settings'), keys: '', run: () => openSettings() } : null,
        openPalette ? { id: 'palette', group: 'app', name: () => t('shortcutsHelp.palette'), keys: `${mod} + K`, run: () => openPalette() } : null,
        desktop && openMini ? { id: 'mini', group: 'app', name: () => t('shortcutsHelp.mini'), keys: mac ? '⌘ + ⇧ + M' : t('shortcutsHelp.miniKeys'), run: () => openMini() } : null,
        radio && radio.daily ? { id: 'daily', group: 'app', name: () => t('commandPalette.daily'), keys: '', run: () => radio.daily() } : null,
        sleep ? { id: 'sleep30', group: 'app', name: () => t('commandPalette.sleep30'), keys: '', run: () => sleep.setMinutes(30) } : null,
    ].filter(Boolean);
}
