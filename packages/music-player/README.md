# uppwind-music-player

Standalone, zero-dependency ES module music player package powering the playback engine, bottom player bar (`.mu-bar` / `.mp-bar`), full-screen Now Playing view (`.npfs`), queue management, Media Session (`navigator.mediaSession`), and responsive desktop/mobile layout across Uppwind and companion sites.

## Features

- **Playback Engine (`createEngine`)**: HTML5 `<audio>` engine with context playback, user queue (`addToQueue`, `playNext`, `removeFromQueue`, `clearQueue`), Fisher–Yates shuffle, 3-state repeat (`off` → `all` → `one`), `localStorage` state & position persistence, preview URL fallback, and optional live radio integration.
- **Player Bar (`createBar`)**: Responsive 3-zone transport bar (Now Playing cover/title/artist/actions, transport controls + scrubbable seek range, queue/volume/fullscreen controls) supporting both `@container` queries and `@media (max-width: 1000px)` phone viewports.
- **Fullscreen View (`createFullscreen`)**: Full-bleed Now Playing overlay with animated canvas backdrop, vinyl fallback, transport controls (`shuffle`, `prev`, `play`, `next`, `repeat`, `seek`, `mute`, `volume`), and keyboard shortcuts (`Space`, `M`, `N`, `P`, `←`/`→`, `Escape`).
- **Media Session (`navigator.mediaSession`)**: Automatic OS/browser media keys and lock-screen metadata (`play`, `pause`, `stop`, `previoustrack`, `nexttrack`, `seekto`, `seekbackward`, `seekforward`).
- **Pure Host Adapter Contract**: Zero hardcoded routes, globals, or label assets. All track resolution, account/like actions, external volume buses, and context menus are injected via `host` and `options`.

---

## Installation

The package lives only here, in `packages/music-player/` of the `kaonaya-studio/uppwind` repository. Another app (Kaona Player) keeps a copy of the folder and refreshes it from here:

```bash
# from the root of the other app, with a checkout of kaonaya-studio/uppwind next to it
git -C ../uppwind fetch origin main
git -C ../uppwind archive origin/main packages/music-player | tar -x
```

Then point the app's `package.json` at the copy: `"uppwind-music-player": "file:packages/music-player"`.

---

## Quick Start

Include the stylesheet and import `createPlayer`:

```html
<link rel="stylesheet" href="/path/to/uppwind-music-player/music-player.css">
<footer id="player-bar"></footer>

<script type="module">
  import { createPlayer } from '/path/to/uppwind-music-player/index.js';

  const TRACKS = {
    'track-1': {
      id: 'track-1',
      title: 'Midnight Signal',
      artist: 'Aether',
      album: 'Nocturnes',
      cover: '/covers/nocturnes.jpg',
      duration: 214,
      streamUrl: '/audio/midnight-signal.mp3'
    }
  };

  const player = createPlayer({
    root: document.getElementById('player-bar'),
    host: {
      resolveTrack: (id) => TRACKS[id] || null,
      onEvent: (type, payload) => {
        console.log('[player event]', type, payload);
      }
    },
    options: {
      storageKey: 'my-site:player:v1',
      mediaSession: true,
      fullscreen: true
    }
  });

  player.playTracks(['track-1'], 0, 'album:nocturnes', 'Nocturnes');
</script>
```

For classic synchronous `<script>` tags without ES module bundlers, load `music-player.js` directly to expose `window.UppwindMusicPlayerCore.createPlayer`.

---

## API Reference

### `createPlayer({ host, root, options })`

Creates an integrated player instance combining the playback engine, optional mounted player bar (`root`), and fullscreen view.

#### `host` Adapter Callbacks (all optional except track resolution)

| Property | Signature | Description |
| :--- | :--- | :--- |
| `resolveTrack` | `(id: string) => Track \| Promise<Track \| null>` | Resolves a track ID into `{ id, title, artist, album, cover, duration, streamUrl, previewUrl }`. |
| `getTrackSync` | `(id: string) => Track \| null` | Optional synchronous fast-path lookup before `resolveTrack`. |
| `getDefaultTracks` | `() => { ids: string[], ctxKey?: string, ctxTitle?: string }` | Fallback track list when `play()` is called with an empty queue. |
| `onEvent` | `(type: string, data: any) => void` | Receives lifecycle events: `'play'`, `'pause'`, `'ended'`, `'time'`, `'state'`, `'error'`, `'like'`, `'addToPlaylist'`, `'queue'`, `'navigate'`. |
| `contextMenu` | `(items: MenuItem[], event: MouseEvent, info: object) => void` | Custom right-click menu handler on the Now Playing bar area. |
| `getVolume` | `() => number` | Returns initial volume (`0` to `1`) from an external audio bus. |
| `setVolume` | `(v: number) => void` | Pushes volume updates (`0` to `1`) to an external audio bus. |
| `onVolumeChange` | `(cb: (volume: number, muted?: boolean) => void) => () => void` | Subscribes to external volume changes; returns an unsubscribe function. |
| `isLiked` | `(id: string) => boolean` | Returns whether track `id` is liked by the user. |
| `toggleLike` | `(id: string) => boolean` | Toggles liked state for track `id` and returns the new state. |
| `onTrackPlayed` | `(id: string, ctxKey: string) => void` | Called once per track playback start for play-count / scrobble tracking. |
| `onDurationLoaded` | `(id: string, seconds: number) => void` | Called when HTMLAudioElement resolves real metadata duration. |
| `loadSource` | `(audio: HTMLAudioElement, track: Track, url: string) => boolean \| Promise<boolean>` | (1.1.0) Attach the source yourself: `false` lets the engine set `audio.src`; `true` = attached now; a Promise = attached later (`loading` meanwhile; `false`/rejection marks the track unavailable). Called for every track. |
| `isTransient` | `(trackId: string, ctxKey: string) => boolean` | (1.1.0) `true`: the saved state keeps only volume/mute/shuffle/repeat, not this context's tracks, queue or position. |
| `playsOffline` | `() => boolean` | (1.9.9) `true`: some of your titles play without a network (files on the device). A title that fails while offline is reported (`'error'`) and passed over, as it is online. By default the player stops on it, and Play loads it again once the network is back. |
| `transport` | `() => null \| { time, duration, paused, loading, play, pause, seek, trackTime }` | (1.3.0) Drive playback from your own clock instead of the `<audio>` element (e.g. a Web Audio render longer than the track). While it returns an object, state, controls, seeking and the Media Session go through it and the element's `ended` does not advance: call `trackEnded()` when your clock reaches the end. |
| `openFullscreen` | `(engine: object) => boolean` | Optional custom fullscreen override; return `true` if handled externally, or `false`/`undefined` to use the built-in `.npfs` view. |
| `radio` | `{ rooms, getState, play, toggle, stop, subscribe }` | Optional live radio adapter when `options.liveRadio` is `true`. |

#### `options`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `offline` | `boolean` | `false` | Enables offline-friendly mode. |
| `mediaSession` | `boolean` | `true` | Registers `navigator.mediaSession` metadata and action handlers. |
| `fullscreen` | `boolean` | `true` | Enables the full-screen player view. |
| `canvasVideo` | `boolean` | `true` | Enables animated canvas background in fullscreen view. |
| `liveRadio` | `boolean` | `false` | Enables live radio source integration via `host.radio`. |
| `storageKey` | `string` | `'mp-state'` | `localStorage` key for persisting queue, shuffle, repeat, volume, and seek time (`''` to disable). |
| `eventName` | `string` | `''` | Optional `window` `CustomEvent` name dispatched on every state change. |
| `muteQueryParam` | `boolean` | `true` | Mutes audio output automatically when `?mute=1` is present in the URL. |
| `likeButton` | `boolean` | `true` | Shows/hides the heart button in the player bar. |
| `addButton` | `boolean` | `true` | Shows/hides the add-to-playlist button in the player bar. |
| `queueButton` | `boolean` | `true` | Shows/hides the queue button in the player bar. |
| `fullscreenButton` | `boolean` | `true` | Shows/hides the fullscreen button in the player bar. |
| `mediaSeekButtons` | `boolean` | `true` | Registers the Media Session's `seekbackward`/`seekforward`; iOS then shows ±10 s instead of previous/next on the lock screen, so an iPhone app may pass `false`. |
| `locale` | `string` | `'en'` | Interface language: `'en'`, `'fr'`, `'es'` or `'de'` (English when unknown). The exported `LOCALES` holds every text. |
| `strings` | `object` | `{}` | Overrides any text by its key in `LOCALES.en` (for example `{ nothingPlaying: 'Silence' }`). |

#### Player Instance Methods

- `playTracks(idsOrTracks, startIndex, ctxKey, ctxTitle, opts)` — Load and play a list of track IDs or track objects.
- `playTrack(idOrTrack, ctxKey, ctxTitle)` — Play a single track.
- `play()` / `pause()` / `toggle()` / `stop()` — Transport playback controls.
- `next()` / `prev()` — Advance to next track (consuming user queue first) or return to previous track / start of track.
- `seek(seconds)` — Seek to position in seconds.
- `trackEnded()` — (1.3.0) The host's transport reached the end of the track: repeat one, the next track, or the end of the context (as the element's `ended`).
- `setVolume(0..1)` / `toggleMute()` — Adjust volume or toggle mute.
- `toggleShuffle()` — Toggle Fisher–Yates shuffle while preserving current track.
- `cycleRepeat()` — Cycle repeat mode (`'off'` → `'all'` → `'one'`).
- `addToQueue(idsOrTracks)` / `playNext(idsOrTracks)` — Append or prepend tracks to the priority user queue (`fileUser`).
- `extendContext(idsOrTracks, ctxKey)` — (1.2.0) Append tracks to the end of the playing context (only while it is still `ctxKey`), e.g. an endless station.
- `extend(ids)` — Add titles at the end of the current context (not the user queue); returns how many were added.
- `replaceUpcoming(drop, ids)` — Take the titles of `drop` not reached yet out of the context and add `ids` at its end (the current title, the played ones and the user queue stay; nothing changes when none of `ids` can come in); returns `{ removed, added, ids }`.
- `dropUpcoming(ids)` — Take the titles of `ids` not reached yet out of the context, nothing in their place (the current title, the played ones and the user queue stay); returns how many left.
- `contextIds()` — The titles of the current context, in list order, played or not.
- `removeFromNext(offset, { skip })` — Take the title at `offset` of « up next » out of the context; with `skip`, out of this round only. `insertInNext(ids, offset)` puts it back at its place in the list.
- `removedIds()` — The titles taken out of the current context since it started.
- `removeFromQueue(index)` / `clearQueue()` / `queue()` — Inspect or mutate the active queue (`{ current, user, upNext, ctx }`).
- `state()` / `time()` — Read current player state snapshot and playback time in seconds.
- `openFullscreen()` / `closeFullscreen()` / `isFullscreenOpen()` — Control the fullscreen Now Playing view.
- `mountBar(element, barConfig)` / `paintBar(force)` — Mount or repaint the player bar DOM.
- `on(listener)` — Subscribe to state changes (returns unsubscribe function).
- `destroy()` — Clean up audio, timers, event listeners, and DOM nodes.

---

## CSS Custom Properties (`--mp-*`)

Override `--mp-*` variables on `:root` or on the `.mp-bar` container:

```css
:root {
  --mp-bg: #11131a;
  --mp-text: #f3f4f8;
  --mp-muted: rgba(243, 244, 248, 0.62);
  --mp-dim: rgba(243, 244, 248, 0.38);
  --mp-line: rgba(255, 255, 255, 0.08);
  --mp-accent: #ff4d5e;
  --mp-accent-2: #ff7a59;
  --mp-play-bg: #ffffff;
  --mp-play-fg: #0b0c10;
  --mp-font: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  --mp-mono: 'JetBrains Mono', monospace;
}
```

---

## Source & Versioning

- **Source of truth**: `packages/music-player/` in `kaonaya-studio/uppwind`, and nowhere else. The standalone `uppwind-music-player` repository is archived since 1.9.0; its automatic sync is gone.
- **Changes made in a copy** (Kaona Player): bring them back here in a pull request, with a `CHANGELOG.md` entry, before the next refresh of the copy, so the two never drift apart again.
- **Semantic Versioning**: Follow SemVer (`1.x.y`) in `package.json` and `CHANGELOG.md` so apps that keep a copy can tell which version they hold.

## License

Copyright (C) 2026 Lucas Moreau (Kaonaya). Licensed, at your option, under [FSL-1.1-ALv2](LICENSE-FSL.md) or [GPL-3.0-only](LICENSE-GPL.txt). These licences cover this package only, not the rest of the Uppwind repository. Kaona Player uses it under the GPL.
