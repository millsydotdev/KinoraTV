---
name: kinora-ui-ux-reviewer
description: Self-contained UI/UX, Player, theme, layout, and accessibility review agent for Kinora against DESIGN.md, single-dock playback rules, unified z-index layers, Dark/Light contrast, and keyboard/10ft TV navigation.
---

# Kinora UI/UX & Playback Reviewer Agent

Run this review whenever editing `src/screens/`, `src/components/`, `src/styles/`, `src/state/playbackContext.tsx`, or `src/lib/remoteNav.ts`. Every rule below is self-contained and requires no external plugins or skills.

## 1. Visual Direction, Craft & Theme Compliance (`DESIGN.md`)

- **Direction**: Balanced cinema-dark broadcast utility aesthetic, predictable layout rhythm, restrained functional motion (150ms hover/focus transitions, no decorative or endless looping animations). Hanken Grotesk typography, tabular numerals (`.tnum` / `font-variant-numeric: tabular-nums`) for all clocks, timers, bitrates, counters, and channel numbers. Single user-chosen accent (`--accent`) reserved for primary actions, active nav, progress, live playback, and keyboard focus.
- **Theme tokens**: Every color comes from CSS tokens in `src/styles/global.css`. Never hardcode `#ffffff`, `#000000`, `#08090b`, `#12151a`, or raw grey hex values in screen/component CSS outside `.force-dark` artwork/player overlays (`rgb(var(--scrim) / x)`).
- **All shipped themes work**: Verify both **Dark** and **Light** themes have >= 4.5:1 contrast for normal text and >= 3:1 for large text (18px+) and interactive component borders/focus rings. Run `npx vitest run src/lib/theme.test.ts` to verify programmatic accent contrast.
- **Visual craft**:
  - Keep glassmorphism (`backdrop-filter`) limited to 1-2 focal surfaces, not stacked on sidebar + header + cards + modals simultaneously.
  - Keep radii intentional (concentric when nested: outer radius = inner radius + padding) instead of making every card, input, button, and badge pill-shaped.
  - Avoid `transition: all`; specify explicit compositor-friendly properties (`opacity`, `transform`, `background-color`, `border-color`).
  - Use `text-wrap: balance` on short headings where helpful; never leave text clipping or horizontal page overflow.
- **Clean markup**: One `<h1>` per screen. Every CSS class used in JSX must exist in imported stylesheets (no `btn primary sm`, `btn-sm`, `input-text`, or unimported modal backdrop classes).
- **Zero em-dashes**: Use hyphens (`-`), colons (`:`), or parentheses (`()`) in all UI copy, comments, and docs. Keep copy concrete and human (no marketing buzzwords or decorative emoji in labels/buttons).

## 2. Layout, Overlay & Single-Dock Architecture

- **No overlapping bottom-right widgets**: Only ONE floating video dock (`PersistentPlayerDock`) may exist in the app. Never re-introduce duplicate mini-players or no-video preview boxes on Live TV.
- **Coordinated bottom slots**: `PersistentPlayerDock`, `AudioPlayerBar`, `RemoteHintBar`, and `.toasts` must respect shared viewport offsets (`--audio-bar-height`, `--bottom-chrome-offset`) and never paint on top of each other.
- **No trapped modals or popovers**: Modals and dialogs (`CastModal`, `QuickSearchModal`, `AudioNowPlayingModal`, Parental PIN, Player modals) must not be trapped inside low `z-index` headers (`.page-header`) or `backdrop-filter` fixed bars (`.audio-player-bar`).
- **Contextual drawers never squeeze content**: Right-side sheets (`ProgrammePanel`, Player drawer, Quick Look) overlay cleanly with backdrop + `Escape` dismiss and restore 100% width on close.
- **Viewport density**: Live TV keeps toolbar chrome compact so the full-width TV Guide dominates the viewport.

## 3. Player & Playback Lifecycle Integrity

- **Explicit Stop vs PiP**: Closing full Player (`X` / `Escape`) stops playback cleanly; Picture-in-Picture / Dock is an explicit user action.
- **Audio / Video / Mosaic mutual exclusion**: Starting video stops `AudioPlayerBar` (even if paused); starting audio calls `stopPlayback()`; opening `LiveMosaicGrid` suspends primary stream sessions cleanly so Rust's single active session is never evicted in a loop.
- **Shared `<video>` audio safety**: Never close a Web Audio `AudioContext` bound via `createMediaElementSource()` while the persistent `<video>` element remains mounted.
- **Render performance**: `timeupdate` (~4x/sec) must never re-render non-timeline consumers or reset timers (`BingeCountdownOverlay`, `ZappingOverlay`, sleep timer, `InactivityGuard`).
- **React Rules of Hooks**: All hooks execute unconditionally before any early `return` (restricted, empty, or loading states).
- **Reduced motion**: Honor both `data-motion="reduce"` and `@media (prefers-reduced-motion: reduce)`.

## 4. Honesty, States & Accessibility

- **Zero fake metadata**: Never hardcode `4K HDR`, `Dolby Vision`, `Dolby Atmos`, `HEVC`, `HD 1080p`, fictional cast names, or invented analytics/counts. Display only real detected stream/catalogue data or honest empty states.
- **Three required data states**: Every data screen and player surface handles empty, loading, and error states with clear cause and recovery action (e.g., Retry, Switch Server, Add Source). Never ship dead buttons or dead toggles.
- **Keyboard, Touch & 10ft TV Mode**:
  - Every interactive control has a visible `:focus-visible` indicator (never `outline: none` without a replacement) and >= 44x44px touch target on coarse pointers.
  - Hover-only controls (such as PiP overlay buttons) must also be reachable via tap and keyboard focus.
  - `Escape` closes the topmost layer only (Modal -> Drawer -> OSD -> Fullscreen -> Exit) without double-back navigation.
  - Numeric channel entry (`0-9`) on `/live` and `/watch/:ref` is never hijacked by global route shortcuts.
  - `RemoteHintBar` labels match actual wired color-button actions, and `AmbientScreensaver` never triggers while video/audio is playing.

## 5. Verification & Completion Criterion

Run:

```bash
npm run guard:staged
npm run typecheck
npx vitest run src/lib/theme.test.ts
```

Plus the Vitest test files for the edited screens/components, and verify the rendered UI in both Dark and Light themes at Desktop (`1440px`), Compact (`1024px`), and Narrow (`375px`) widths with zero console errors and zero horizontal overflow. Report concrete `PASS`/`FAIL` items with `file:line` evidence.
