# Changelog

All notable changes to `uppwind-music-player` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.9.9] - 2026-12-26

### Added

- `host.playsOffline()`: `true` when some of the host's titles play without a network (files on the device). A title that fails while offline is then reported to the host (`'error'`) and passed over, as it is online. Without it, nothing changes: the player stops on that title, as since 1.9.7.

## [1.9.8] - 2026-12-26

### Changed

- The package is now also offered under GPL-3.0-only: FSL-1.1-ALv2 or GPL-3.0-only, at your option (`license` in `package.json`, full texts in `LICENSE-FSL.md`, the former `LICENSE.md` unchanged, and `LICENSE-GPL.txt`). The rest of the Uppwind repository keeps its own licence.
- In the bar, a title and an artist name are marked as not to be translated by the browser, and a live station's name is kept in `data-i18n-nom`. In the code since 24 December, listed here for those who hold a copy.

## [1.9.7] - 2026-12-26

### Fixed

- A network cut no longer marks titles as unavailable. The player stops on the current title instead of skipping through the whole list, and Play loads it again from where it stopped once the network is back.
- A title marked unavailable after a playback error is available again as soon as it plays, when the network comes back, or when another title plays after three or more failures.

## [1.9.5] - 2026-12-23

### Fixed

- A title taken out of « up next » (`removeFromNext`) no longer comes back when shuffle is turned on or off, when a shuffled list starts another round, or at the next start. Put back with `insertInNext`, it finds its place in the list again, even when the list holds it twice or when several titles were taken out.

### Added

- `removeFromNext(offset, { skip: true })`: a title only passed over, or moved to the user's queue. It leaves this round and stays in the list, as before.
- `removedIds()`: the titles taken out of the context since it started.

## [1.9.4] - 2026-12-20

### Fixed

- The player starts when the browser blocks storage. Naming `localStorage` throws there, `typeof` included, and that stopped the engine and the bar. Every access is now guarded; the volume, the queue, the titles heard and the time display are kept in memory until the page closes.

## [1.9.3] - 2026-12-16

### Fixed

- Space plays or pauses in the full-screen view when a slider (seek, volume, a setting) or a button clicked with the mouse still has the focus. A button reached with the keyboard keeps Space as usual; holding Space no longer toggles again and again.

## [1.9.2] - 2026-12-13

### Fixed

- Space in the built-in full-screen view plays or pauses again, as the shortcut list says, instead of closing the view. `open()` puts the focus on the Close button, and Space pressed a focused button. Until that focus moves, Space now goes to play / pause; a button the user reaches with Tab still takes Space as usual. The matching Space key-up is cancelled too, since Firefox presses a focused button on key-up.

## [1.9.1] - 2026-12-13

### Changed

- The package is licensed under FSL-1.1-ALv2 (`license` in `package.json`, full text in `LICENSE.md`, now part of `files`), instead of `UNLICENSED`. The rest of the Uppwind repository keeps its own licence.

### Fixed

- The volume slider no longer keeps an old value after the volume changes elsewhere. A clicked slider kept the page's focus, so the bar (and the full-screen view) skipped repainting it: a volume set from another control (the room's small player on Uppwind, a media key) was heard but not shown. A slider now counts as held only while pressed, or within 0.6 s of its own input, in a page that has focus.

## [1.9.0] - 2026-11-28

Kaona Player's changes, made in its own copy of the package (its 1.5.0 and two later fixes), brought back here. This folder is now the only source of the package: the separate `uppwind-music-player` repository is archived, and Kaona Player takes its copy from here.

### Added
- `extend(ids)`: titles added at the end of the context (not to the user's queue), the ones already in it left out. Gives how many were added.
- `replaceUpcoming(drop, ids)`: the titles of `drop` not reached yet leave the context and `ids` come at its end, as `extend` does. The title playing, those already played, the user's queue and the order of the others stay. When none of `ids` can come in, nothing changes. Gives `{ removed, added, ids }`.
- `dropUpcoming(ids)`: the titles of `ids` not reached yet leave the context, nothing in their place. Gives how many left.
- `contextIds()`: the titles of the context, in the list's order, played or not.
- `state().ctx.run` / `queue().ctx.run`: a count of the lists started by `playTracks`, so a host can tell the same context played again.
- `options.locale` (`'en'`, `'fr'`, `'es'`, `'de'`), `options.strings` and the exported `LOCALES`: every text of the bar and the full-screen view goes through them; English stays the default.
- `options.mediaSeekButtons` (default `true`): `false` leaves out the Media Session's seek handlers, so iOS shows previous/next on the lock screen instead of ±10 s.

### Changed
- A true shuffle: a uniform draw, each title once a round, and the round of a context goes on from one play to the next (`<storageKey>:heard`, 20 contexts).
- The full-screen cover asks a Jellyfin server for 1200 px instead of 600 (`maxWidth`), so it stays sharp on a TV.
- The underline of the bar's links only shows with a real pointer (`@media (hover: hover)`): on a touch screen `:hover` stuck after a tap.

### Fixed
- A shuffled list of more than 500 titles came back after a restart cut to its first 500, in the list's order: it comes back whole.
- The full-screen cover shows even when its server refuses CORS.

## [1.8.1] - 2026-11-27

### Changed
- The seek bar advances 4 times a second (a 250 ms timer) instead of on every animation frame, and nothing runs while paused, while `host.shouldAnimateBar()` is false or the tab is hidden. Dragging the thumb and the rewind glide keep their own rhythm.
- The bar's times, `aria-valuetext`, `--p`, `--pn` and the seek range are written only when they change; a time keeps its text node (`data`) instead of replacing it (`textContent`).

## [1.8.0] - 2026-11-25

### Added
- The seek fill rewinds to zero (450 ms) on a track change instead of jumping, and glides to the clicked point (220 ms).
- The volume slider stretches a little when pushed past its maximum (drag or wheel) and springs back.
- The volume fill warms from blue to a bright violet as it rises, with a soft glow (`--pn`, 0–1, set next to `--p`).
- The elapsed time is a button: a click (or Enter / Space) flips it like a card (rotateX) to the remaining time (`−2:50`) and back; the choice is kept under `storageKey + ":time"`. No flip under reduced motion, `uw-calm`, `uw-lite` or `data-perf="low"`.

## [1.7.0] - 2026-11-24

### Added
- `openFullscreen(fromEl)`: the full-screen cover grows out of `fromEl` (e.g. the bar's cover) and shrinks back into it on close.
- A bubble shows the volume (0–100) above the volume slider while it changes (drag, wheel, keyboard).

## [1.6.0] - 2026-11-24

### Changed
- The mute button is one live speaker drawing: its two waves fade out one by one as the volume goes down, and a slash draws across it when muted (`.mu-i--vol`, `data-vol` 0 / 1 / 2 on the button).

## [1.5.0] - 2026-11-24

### Added
- Play and Pause are one drawing that morphs (two triangle halves become two bars); the triangle is centred in the button. Pressing it sends a ring outwards.
- Next / Previous slide the old cover out and the new one in, in the direction of the jump (auto-advance counts as next).
- Repeat turns once on every change; Shuffle tilts when toggled.
- The seek bar thickens on hover and a bubble shows the time under the pointer (`.mp-seek-bub`).
- All of it is skipped with `prefers-reduced-motion`, a hidden page, or the host's `html.uw-calm` / `html.uw-lite`.

## [1.4.0] - 2026-11-24

### Added
- `host.setBarTitle(el, text)`: the host may set the bar's track title itself (Uppwind blurs the old title out and the new one in). The text must be set synchronously; without the hook the engine sets `textContent` as before.

## [1.3.0] - 2026-10-23

### Added
- `host.transport()`: the host may drive playback from its own clock instead of the `<audio>` element (Uppwind's stretched version plays its own, much longer sound). Return `null`, or `{ time(), duration(), paused(), loading(), play(), pause(), seek(s), trackTime() }`. While one is returned, `state()` (`time`, `duration`, `playing`, `loading`, and the new `transport: true`), `time()`, `play()`, `pause()`, `toggle()`, `seek()`, `prev()`, `stop()` and the Media Session (playback state, lock-screen actions) go through it, and the element's `ended` no longer advances.
- `trackEnded()`: the host says the track is over (its clock reached the end): the same as the element's `ended` (repeat one, the next track, or the end of the context).

## [1.2.0] - 2026-10-22

### Added
- `extendContext(ids, ctxKey)`: appends tracks to the end of the playing context without restarting it (an endless station); does nothing if the context is no longer `ctxKey`.

### Fixed
- `insertInNext()` inserted track ids into `order`, which holds indices into the context: the inserted rows then resolved to nothing.

## [1.1.0] - 2026-10-19

### Added
- `host.loadSource(audio, track, url)`: the host may attach a track's source itself (an address it must fetch first, an HLS stream through MSE). Return `false` to let the engine set `audio.src`, `true` when attached synchronously, or a Promise: the engine reports `loading` until it settles, then plays if still wanted (Pause during the wait cancels), or marks the track unavailable on `false` / rejection. Called for every track, so the host can tear down what it attached for the previous one.
- `host.isTransient(trackId, ctxKey)`: when it returns `true`, the saved state keeps only the settings (volume, mute, shuffle, repeat), never that context's tracks, queue or position.

## [1.0.1] - 2026-10-18

### Fixed
- The saved context restored on reload keeps up to 2000 tracks again (was 500), like the player before the extraction: beyond 500 the saved shuffle order no longer matched and was reset.
- The standalone primitives (`:where(.mu-bar) …`: font, line-height, colour, `.mu-ib`, `.mu-link`, `.mu-live`…) no longer apply to a bar mounted inside a `.mu` window, whose host stylesheet provides them: they overrode the font and line-height `.mu` passes down and added a border to the Live pill.
- `.mu-np__t.mu-link` keeps the title white when the host's `.mu-link { color: inherit }` loads after this stylesheet.

## [1.0.0] - 2026-10-18

### Added
- Initial extraction of `uppwind-music-player` (`createPlayer`, `createEngine`, `createBar`, `createFullscreen`, `ICONS`, `formatTime`).
- Pure `host` adapter architecture decoupling track resolution, user likes, playlists, external volume synchronization, context menus, and optional live radio from host site globals.
- Responsive player bar (`music-player.css`) with `--mp-*` custom properties (and `--mu-*` fallbacks), `@container` queries, and `@media (max-width: 1000px)` mobile layout.
- Built-in fullscreen Now Playing view (`.npfs`) with animated canvas background, transport controls, and keyboard shortcuts.
- Full `navigator.mediaSession` integration (`play`, `pause`, `stop`, `previoustrack`, `nexttrack`, `seekto`, `seekbackward`, `seekforward`).
