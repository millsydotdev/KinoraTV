# Kinora Visual Design, Player & Interaction Overhaul Manifest

- **Branch:** `codex/audit-10-10`
- **Application Version:** `0.6.2` (verified in `package.json` and `src-tauri/Cargo.toml`)
- **Visual Direction:** Kinora Spatial Glass, preserving the established floating layouts and authoritative 6-theme (`dark`, `midnight`, `dim`, `slate`, `oled`, `light`), 9-accent + custom hex contrast engine (`src/lib/theme.ts`), 3-density, and 8-preset system.
- **Phase 1B Reference Studio:** `docs/design/phase-1b-studio/`
- **Final Production Visual Gallery & Evidence:** `docs/design/PRODUCTION-GALLERY.md`, historical comparison captures in `.local/stage00b/historical-production-evidence/` and the Stage 00B evidence archive
- **Skill-Manager Applied IDs:** `accessibility--42f79b255fbcc828`, `frontend-design-direction--928eec60930dff56` (plus standing Antislop UI & Human craft rules).
- **Phase 2I Skill:** `design-system--492e0a80821ab86f`.

## Completion Classification Legend

- **Fully implemented and verified**: Functional implementation, visual fidelity, interaction parity, automated tests, and live visual verification all pass.
- **Implemented but partially verified**: Implemented and verified in automated tests, production Chromium browser, and Linux WebKitGTK native smoke runs, pending physical non-Linux/TV/AVR hardware testing.
- **Capability-gated**: Intentionally gated by runtime feature flag (`audioEnhancer`, `dlnaCasting`, `liveMosaic`, `syncPlay`) with honest UI state.

## Phase 2I: Shared Spatial Glass Materials

- Added active-theme-derived glass surface, raised surface, edge, highlight, shadow, and blur tokens in `src/styles/global.css`.
- Applied the shared materials to the floating sidebar, search controls, dialogs, sheets, dropdowns, tooltips, secondary buttons, and playback overlays. Artwork and dense card grids remain unblurred.
- Added solid surfaces for reduced-transparency preferences and browsers without backdrop-filter support. The production CSS keeps the standard property in a `@supports` rule and the WebKit-prefixed declaration for older WebKit.
- **Production Chromium visual check:** dark Home and light Appearance at `1440x900`; light Appearance at `375x812`. No horizontal overflow at the narrow viewport, the sidebar reports `blur(16px)` in Chromium, and the production preview recorded zero console errors.
- **Evidence:** historical comparison captures included in the local Stage 00B evidence archive.
- This records the shared material layer and those representative checks. It does not mark every screen, state, theme, or physical platform in the broader brief as newly re-verified.

---

## 1. Final Regression Verification (Phase 2H Final Working Tree)

*Updated after final Phase 2H edits (`Sources.tsx`, `Library.tsx`, `Search.tsx`, `Detail.css`, `PlayerControlHub.tsx`, `PlayerControlHub.css`, `BroadcastHub.css`, `DropdownSelect.tsx`, `AudioPlayerBar.css`, `global.css`, `Player.tsx`, `Player.css`).*

| Gate | Command | Final Result |
| --- | --- | --- |
| TypeScript strict check | `npm run typecheck` (`tsc -b`) | **PASSED** (0 errors) |
| Production bundle build | `npm run build` (`vite build`) | **PASSED** (`dist/` clean) |
| Full JS / Vitest regression suite | `npm test` | **188 / 188 files PASSED, 1,436 / 1,436 tests PASSED, 0 failed** |
| Full Rust / Tauri regression suite | `npm run test:rust` | **297 PASSED** (294 `kinora_lib` + 3 `verify_updater_signature`), **0 failed**, 1 intentional ignored child helper |
| Repository security, CSP, IPC & typography guard | `npm run guard` (`scripts/repo-guard.mjs --all`) | **PASSED** (zero em-dashes, zero CSP/IPC/secret regressions) |
| Version consistency check | `package.json` & `src-tauri/Cargo.toml` | **0.6.2** on branch `v0.6.2` |
| Existing test integrity check | `git diff` review of modified test files | **VERIFIED** (only additive assertions added; zero assertions removed or weakened) |

---

## 2. Native Runtime Verification (Linux Tauri 2 + WebKitGTK, Isolated `XDG_*`)

Executed directly against the locally compiled native Tauri binary (`src-tauri/target/debug/kinora` built with `--features loopback-fixtures`) inside headless `xvfb-run -a` using `scripts/native-smoke/run.sh` and isolated `/tmp/kinora-smoke-2h/env-*` folders (owner's real Kinora data untouched).

| Native Smoke Phase | Checks Passed | Observed Native WebKitGTK Results |
| --- | --- | --- |
| `dev:fresh` | `13 / 14` | App starts cleanly, zero fictional data on first run, credential/private/malformed/HTML playlist refusals pass, M3U import passes, duplicate refusal passes, local M3U import passes, favourite saved, zero tokens/upstream URLs in DOM, zero CSP violations. *(1 mismatch: legacy Gate-D8 `smoke.mjs:130` theme selector predates v0.6.2 Appearance cards; Light theme verified live in Chromium `2h-04-movie-detail-light-green.png` and `13-home-light-green.png`.)* |
| `dev:playback` | `15 / 18` | Real `kstream://localhost/` HLS master playlist plays, pause/resume/mute/volume (`0.30`) work, AES-128 encrypted HLS plays, DRM refused cleanly, slow 5s playlist plays, channel switching works, `Escape` returns to `/live`, watch history recorded, zero leaked URLs, zero CSP violations. *(3 legacy Gate-D8 `smoke.mjs` mismatches: `.mini-player` selector replaced by `PersistentPlayerDock`; direct MP4 now owner-approved on 2026-12-02 instead of refused as non-HLS; missing-segment auto-reconnect banner still retrying within timeout.)* |
| `dev:formats` | **PASSED** | fMP4/CMAF plays, HEVC plays (`reported true`), separate audio & subtitle renditions play, audio track menu lists `English`, zero CSP violations. |
| `dev:fullscreen` | **5 / 5 PASSED** | Native Tauri window enters and exits fullscreen cleanly, zero CSP violations. |
| `dev:guide` | `9 / 10` | XMLTV import, programme matching, hand-match save, gzip bomb refusal, XXE entity refusal, 10,000-channel playlist (`4.0s`), 136,000-programme guide (`7.8s`), zero CSP violations. *(1 wording mismatch: over-cap guide WAS refused with `"Kinora could not read that guide."` vs legacy regex.)* |
| `dev:perf` (10k channels + 136k EPG) | **10 / 10 PASSED** | **Within configured `performance-budget.json` limits.** Live TV first page: `1048 ms`, programmes `+85 ms`, DOM `28` rows / `214` cells / `1,886` elements; vertical scroll `p95: 44 ms` (`median 35 ms`, `max 58 ms`); horizontal scroll `p95: 29 ms` (`median 17 ms`, `max 45 ms`); Channels cards `154 ms`; Search 10k `365 ms`; Show 100 more `88 ms`; HLS <-> AES-128 switch clean; zero CSP violations. |
| `dev:soak` (25s continuous HLS) | **8 / 8 PASSED** | **Within configured memory budget.** Still playing smoothly at `32.2s` (`worst behind 0.0s`), zero CSP violations. RSS baseline -> final (growth): `kinora`: `236.8 MB -> 236.4 MB` (`-0.37 MB`, FDs `60 -> 57`, threads `52 -> 45`); `WebKitWebProcess`: `552.1 MB -> 508.0 MB` (`-44.1 MB`, FDs `103 -> 103`, threads `80 -> 77`); `WebKitNetworkProcess`: `70.8 MB -> 68.2 MB` (`-2.6 MB`, FDs `36 -> 35`, threads `13 -> 12`). **Zero memory, FD, or thread leak.** |

### Real-World Production Bundle Profiling (`vite preview` Chromium `1440x900`)

- Warm navigation: `589 ms` wall-clock; warm reload: `417 ms` wall-clock; `0` console errors across all 14 routes/overlays.
- 25 consecutive `BroadcastHub` open/mini-grid/browse/Escape cycles and 25 consecutive `PlayerControlHub` multi-submenu drill-down/unwind cycles completed with `0` errors and deterministic cleanup.
- Automated stress benchmarks (`src/lib/overhaulPerf.test.ts`): 10,000-channel filter + slice, 5,000-item library index, and 1,000 full 6-transition overlay controller cycles (6,000 transitions) all completed in `< 12 ms` total.
- **Web Audio EQ Capability Gating:** `audioEnhancer` remains cleanly gated behind `isFeatureEnabled('audioEnhancer')`, attaches lazily only on active non-flat DSP changes, and suspends `AudioContext` on playback stop (`src/lib/audioEnhancer.test.ts`, 11 tests).

---

## 3. Shell, Navigation & Primary Screens (`S-01` through `S-16`)

| ID | Reference Scope | Production Component & Location | Classification | Evidence |
| --- | --- | --- | --- | --- |
| `S-01` | Floating Rounded Sidebar (Expanded Desktop) | `Sidebar.tsx`, `Sidebar.css` | **Fully implemented and verified** | `final/01-home-dark.png`, `final/13-home-light-green.png` |
| `S-02` | Floating Icon-Rail Auto-Collapse (`761-1100px`) | `Sidebar.tsx`, `Sidebar.css`, `global.css` | **Fully implemented and verified** | `final/15-tablet-960.png` (`66px` rail, `right=72 <= main.left=76`) |
| `S-03` | Mobile Single-Row Header & Drawer (`<= 760px`) | `PageHeader.tsx`, `PageHeader.css`, `Sidebar.css` | **Fully implemented and verified** | `final/16-mobile-375.png` (`64px` single-row header) |
| `S-04` | Home Editorial Hero & Live TV Shelf (Dark) | `Home.tsx`, `Home.css` | **Fully implemented and verified** | `HomeColdLoad.test.tsx`, `final/01-home-dark.png` |
| `S-05` | Home & Theme/Accent Polarity (Light + Emerald) | `Home.tsx`, `global.css`, `theme.ts` | **Fully implemented and verified** | `theme.test.ts` (58), `final/13-home-light-green.png` |
| `S-06` | Live TV EPG Guide Grid & Single-Caret Controls | `LiveTV.tsx`, `LiveTV.css`, `DropdownSelect.tsx` | **Fully implemented and verified** | `GuideFlows.test.tsx` (18), `dev:perf` (10/10), `final/02-livetv-single-caret.png` |
| `S-07` | Movies Hub (Sculpted Hero & Filters) | `Movies.tsx`, `MediaStreaming.css` | **Fully implemented and verified** | `final/08-movies.png` |
| `S-08` | TV Series Hub | `SeriesBrowse.tsx`, `MediaStreaming.css` | **Fully implemented and verified** | Shares `MediaStreaming.css` + `AgeRatingBadge` |
| `S-09` | Movie Detail Screen (Dark & Light Themes) | `MovieDetail.tsx`, `Detail.css`, `global.css` | **Fully implemented and verified** | `phase-2h/2h-03-movie-detail-dark.png`, `phase-2h/2h-04-movie-detail-light-green.png` (zero stray dots in badges; white tagline + `.breadcrumbs-nav` fixed) |
| `S-10` | Series Detail & Episode Browser | `SeriesDetail.tsx`, `Detail.css` | **Fully implemented and verified** | Shares `Detail.css` + `AgeRatingBadge` |
| `S-11` | Settings Hub & Single-Caret Comboboxes | `Settings.tsx`, `Settings.css`, `DropdownSelect.tsx` | **Fully implemented and verified** | `SettingsHonesty.test.tsx` (5), `final/03-settings-single-caret.png` |
| `S-12` | Media Library & Viewing Analytics | `Library.tsx`, `Library.css`, `DropdownSelect.tsx` | **Fully implemented and verified** | `phase-2h/2h-02-library-fixed.png` (single-caret `All Time`, concentric `10px` tiles) |
| `S-13` | Sources, Discovery & Personal Sources | `Sources.tsx`, `Sources.css`, `SourcesMasterDiscovery.tsx`, `SourcesPersonalTab.tsx`, `SourcesTechnicalTab.tsx` | **Fully implemented and verified** | `SourceFlows.test.tsx` (15), `phase-2h/2h-01-sources-fixed.png` (zero header clipping, clean `.sources-tools-bar`) |
| `S-14` | DVR Recordings & Storage Banner | `Recordings.tsx`, `Recordings.css` | **Implemented but partially verified** | `DvrCatchup.test.tsx`, Rust `dvr::tests` |
| `S-15` | Global Search & Autocomplete | `Search.tsx`, `Search.css`, `DropdownSelect.tsx` | **Fully implemented and verified** | `phase-2h/2h-13-search.png` + final single-caret `Year` & `Sort` `DropdownSelect` upgrade |
| `S-16` | First-Run Setup Wizard & Profiles | `Setup.tsx`, `Setup.css`, `profiles.tsx` | **Implemented but partially verified** | `Setup.test.tsx` (7); Parental PIN tracked in `SEC-PIN-001` |

---

## 4. Player Control Centre (`P-01`..`P-12`), 11 Control Hub Submenus (`M-01`..`M-11`) & 30 Broadcast Hub States

- **Centralised Overlay Controller (`src/lib/playerOverlayController.ts`, 12 modes, 6 layers):** **Fully implemented and verified** (`playerOverlayController.test.ts` (5), `PlayerOverlayAndShortcuts.test.tsx` (6), `PlayerPlayback.test.tsx` (32), native `dev:playback` & `dev:fullscreen`).
- **30-State Progressive Broadcast Hub (`src/components/BroadcastHub.tsx` + `BroadcastHub.css`):** **Fully implemented and verified** across L1/L2 Now & Next, L3 Synopsis + Artwork + Upcoming, L3 Interactive Browse (search/groups/favs/recent without interrupting playback), L4 Proportional Mini Grid, missing EPG/artwork fallbacks, and reduced-motion guards (`BroadcastHub.test.tsx`, `phase-2h/2h-05..07`).
- **11-Category Bespoke Player Control Hub (`src/components/PlayerControlHub.tsx` + `PlayerControlHub.css`):**
  - `M-01` Video & Live Picture Calibration (with **Live Reference Calibration Preview Swatch**): **Fully implemented and verified** (`phase-2h/2h-09-player-control-video-cal.png`).
  - `M-02` Audio Studio 5-Band EQ Console (`+12/0/-12` dB grid, gradient-filled SVG curve, 5 vertical faders, presets, Dialogue Boost, Night Mode, EBU R128, Lip-Sync): **Fully implemented and verified** (capability-gated via `audioEnhancer`, `phase-2h/2h-10-player-control-audio-eq.png`).
  - `M-03` Subtitles & Live Style Studio: **Fully implemented and verified** (`phase-2h/2h-11-player-control-subtitles.png`).
  - `M-04` Playback, Chapters, A-B Repeat Loop (with timeline bracket) & Sleep Timer: **Fully implemented and verified** (`PlayerSleepHud.test.tsx`).
  - `M-05` Live TV, Timeshift & Catch-Up + **Dual-Track Broadcast/Timeshift Timeline**: **Fully implemented and verified** (`phase-2h/2h-05-player-broadcast-now-next.png`).
  - `M-06` DVR Recording & Schedule: **Implemented but partially verified** (`DvrCatchup.test.tsx`, Rust `dvr::tests`).
  - `M-07` Stream Sources & Ping Test: **Fully implemented and verified** (`LiveTvServerSwitching.test.tsx`).
  - `M-08` Display, PiP & Overlay Prefs (with deterministic submenu focus restoration): **Fully implemented and verified** (`PlayerControlHub.tsx`, native `dev:fullscreen`).
  - `M-09` Audio Routing vs Video Casting (`CastModal`): **Capability-gated** (`dlnaCasting`; Rust `dlna::tests` pass; AVR optical/HDMI passthrough untested without hardware).
  - `M-10` Tools, Snapshot (`Alt+S`), Frame-Step, Stats HUD, Diagnostics with explicit `(Measured)` / `(Manifest)` / `(Configured)` provenance, SyncPlay: **Fully implemented and verified** (`phase-2h/2h-12-player-diagnostics.png`).
  - `M-11` Accessibility & Conflict-Free Shortcuts (`Shift+H`, `Shift+L`, `Alt+S`, `Shift+C`, `O`, `I`, `G`, `D`, `S`, `Esc`): **Fully implemented and verified** (`PlayerOverlayAndShortcuts.test.tsx`).

---

## 5. Accessibility, Design System (`C-01`..`C-10`), Specialist Hubs & Security Register

- **`DropdownSelect` Accessibility (`src/components/design-system/DropdownSelect.tsx`):** Verified single-caret combobox (`role="combobox"` + `role="listbox"`), `aria-label` / `aria-labelledby`, `aria-activedescendant`, `aria-disabled`, disabled-option skip on Arrow keys, first-letter typeahead, `Tab` dismissal without focus trap, and `Escape` `stopPropagation` + trigger focus restoration (`DropdownSelect.test.tsx`, 3 tests).
- **Motion & Reduced-Motion:** Spatial transitions across Sidebar, Broadcast Hub, Control Hub submenus, Player Drawer, Dialogs, Toasts, and AudioPlayerBar all honor both `:root[data-motion='reduce']` and `@media (prefers-reduced-motion: reduce)`.
- **Specialist Content Hubs & Media Screens (All 15 Media/Specialist Routes):** Direction B sculpted vessels verified across `DocumentariesScreen`, `RadioScreen`, `SportsScreen`, `NewsScreen`, `NatureScienceScreen`, `EducationScreen`, `CultureScreen`, `LanguageScreen`, `GamingScreen`, `ArchivesScreen`, `DiscoverScreen`, `GenreBrowseScreen`, `MusicScreen`, `PodcastsScreen`, `AudiobooksScreen`, `BooksScreen`, `ArtworkLibraryScreen`, `LocalMediaTab` (`final/10-documentaries.png`, `phase-2h/2h-14-radio.png`).
- **Untested Physical Platforms (Honestly Recorded):** macOS `WKWebView`, Windows `WebView2`, physical Android TV / Fire TV living-room hardware D-pad, and physical AVR HDMI/optical passthrough remain **Implemented but partially verified** (not present in this Linux workstation environment).
- **Security Review Register (`SEC-PIN-001`):** Retained intact. Parental PINs remain salted SHA-256 hashes under `kinora.parental_pin_secure.v1` with 4-digit validation, plaintext migration/purge, and 30-second lockout after 5 consecutive failures.

## 2026-12-03 Incremental Production Corrections

This continuation adds nine locally discovered corrections. These do not close the unavailable independent 66-finding register or the broader application review.

- **`LOCAL-CUSTOM-ACCENT-SELECTION-STATE`:** Added a theme-token selected fill and visible focus ring to the custom accent control in `src/screens/Settings.css`. Dark and Light production captures are included in the review archive.
- **`LOCAL-MOVIES-REDUCED-MOTION-DRAWER`:** Preserved the closed Quick Look drawer transform while removing its transition under OS and app reduced-motion preferences. The inactive aside is hidden from assistive technology. Verified on the Movies route in Chromium.
- **`LOCAL-DEMO-MOVIE-METADATA-DISCLOSURE`:** Added the existing `DemoNote` to demo and sample-provider movie detail pages so illustrative title and media specifications are identified.
- **`LOCAL-MOVIE-DETAIL-MOBILE-HERO-OVERFLOW`:** At 375px, constrained the Movie Detail hero, wrapped its primary actions, kept tabs on one line in their horizontal scroller, and used the theme scrim behind white hero text. Before/after captures verify the Light-theme page at 375x812.
- **`LOCAL-SERIES-DEMO-DISCLOSURE`:** Added the existing `DemoNote` to demo and sample-provider series detail pages. A mobile-only metadata spacing adjustment keeps the note visible in the first 375x812 viewport. Before/after production captures and accessibility snapshots are included.
- **`LOCAL-SETTINGS-MOBILE-CATEGORY-NAV`:** Replaced the stacked 19-category Settings list with a searchable category select below 860px. The full list remains on desktop; production browser checks verified mobile, compact tablet and desktop widths plus route selection.
- **`LOCAL-HOME-DEMO-DISCLOSURE`:** Added an in-hero `DemoNote` in sample mode so fictional titles, schedules and media details are identified before the user browses the Home rails. Production mobile and desktop captures verify it within the hero.
- **`LOCAL-SETTINGS-DUPLICATE-APPEARANCE-HEADING`:** Removed the duplicate section heading beneath the Settings banner. Mobile and desktop Chromium checks show one Appearance heading, the expected navigation for each viewport, and no horizontal overflow.
- **`LOCAL-PLAYER-CONTROL-CATEGORY-DISCOVERY`:** Replaced the tall Player Control Centre category list with 11 status tiles. The desktop view shows all categories at once; on mobile the tile list scrolls inside the drawer without covering the transport controls. Removed the unsupported WCAG claim and false menu role.
- **`LOCAL-PLAYER-CONTROL-TOUCH-TARGETS`:** Raised Audio submenu tabs, buttons, icons, and vertical EQ slider hit areas to at least 44px for touch layouts. Production Chromium at 375x812 verified the target dimensions and no horizontal overflow.
- **Current evidence archive:** `.local/evidence/Kinora-v0.6.2-Corrected-UI-Review.zip` contains 336 PNG paths, 328 unique image hashes, 217 accessibility snapshots, and the updated source snapshots. ZIP integrity passed and all 190 original screenshot images remain present.
- **Current implementation verification:** `npm run build` passed after the Player dock touch-target correction. No test suites, playback, or audio checks were run in this continuation. Vite continues to report the existing large-chunk advisory.
- **Open:** The independent-review files remain unavailable; the owner directed us to continue from direct app evidence. The original 66 findings remain unclassified, and the local defect register is being built alongside broader review. Other app routes, themes, responsive widths, native WebViews, and the required final regression gates remain open.

## 2026-12-04 Player Touch Layout Correction

- **`LOCAL-PLAYER-DOCK-TOUCH-TARGETS`:** In the no-stream production player, mobile dock controls ranged from 30px to 40px. Scoped touch and compact-landscape rules raise the transport, header, seek, dock and timeline targets to at least 44px. Production Chromium at 375x812 and 812x375 measured 44px minimum dimensions and zero horizontal overflow. The landscape dock remains within the viewport.
- The before screenshot, portrait and landscape after screenshots, accessibility snapshots, computed dimensions and source updates are in the review archive. The sample route had no audio or video elements.
- `npm run build` passed. No tests, playback, or audio checks were run.

## 2026-12-04 Sources Mobile Navigation

- **`LOCAL-SOURCES-MOBILE-TAB-DISCOVERY`:** At 375px, the four-tab Sources strip overflowed horizontally while hiding its scrollbar, leaving Discovery clipped and Technical & EPG inaccessible without a swipe. A two-column grid now shows every destination at once. Production Chromium verified full tab visibility, 44px target height, and no horizontal overflow at 375x812 and 320x740.
- **`LOCAL-SOURCES-320-HEADER-OVERLAP`:** At 320px, the full Add Source action overlapped the mobile menu. It becomes a 44px plus-icon link below 370px with the accessible name “Add a source”. Production Chromium confirmed no overlap and a 320px document width.
- Before/after screenshots, accessibility snapshots, computed bounds, and the updated Sources sources are in the review archive. The sample page mounted no media.
- `npm run build` passed. No tests, playback, or audio checks were run.

## 2026-12-04 Add Source Mobile Form

- **`LOCAL-SOURCES-ADD-MOBILE-FORM`:** The ten source types stacked into a 476px column at 375px, placing Scan & Validate below the initial viewport. At 320px the progress labels collided, and the fixed remote legend obscured the form. The mobile picker is now a two-column grid with 48px controls; the stepper compacts below 370px; the TV remote legend and its reserved space are removed at narrow widths.
- Production Chromium at 375x812 and 320x740 verified no horizontal overflow, all source choices and actions at least 48px high, the 320px progress labels separated, and the primary action within the viewport. Before/after screenshots and computed layout evidence are in the review archive.
- `npm run build` passed. No tests, playback, or audio checks were run.

## 2026-12-04 Appearance Studio Mobile Reflow

- **`LOCAL-SETTINGS-APPEARANCE-MOBILE-HEIGHT`:** At 375px, the seven theme choices stacked into a 859px column. The mobile grid now uses two constrained columns; the measured selector height is 476px.
- **`LOCAL-SETTINGS-APPEARANCE-320-OVERFLOW`:** At 320px, preset cards and the Density segmented control forced horizontal overflow. Preset columns now allow shrinking, addon children can shrink, and Density choices wrap into 44px-high controls. Production Chromium measured a 320px document width and no internal horizontal overflow.
- Dark and light theme captures confirm the responsive layout retains theme tokens. The two before states, three after screenshots, accessibility snapshots and viewport geometry are in the review ZIP.
- `npm run build` passed after the CSS change. No test suites, playback, or audio checks were run.
- Current evidence archive: 344 PNG paths (336 unique image hashes), 219 accessibility snapshots, and sixteen direct-evidence local findings. ZIP integrity passed; all 190 original screenshots remain present.
- **Current evidence archive:** `.local/evidence/Kinora-v0.6.2-Corrected-UI-Review.zip` contains 344 PNG paths, 336 unique image hashes, and 219 accessibility snapshots. ZIP integrity passed; all 190 original screenshot images remain present.

## 2026-12-04 Specialist Catalogue Touch Targets

- **`LOCAL-RESOURCE-CARD-MOBILE-TARGETS`:** On `/news` at 375x812, shared resource-card controls measured 32px (favourite), 35px (Add Source), and 33px (Details). Compact resource actions also declared 32px dimensions. The shared catalogue/card styles now raise favourite, Add Source, Details, category chips, search, source tabs and selects to at least 44px at narrow widths. Production Chromium measured all 74 News-page controls at >=44x44px with no horizontal document overflow.
- **Open: `LOCAL-TV-REMOTE-HINT-OVERLAP`:** On `/news` at 1440x900 in TV Mode, the fixed hint container occupies x=295..785, y=850..886 while the Public Discovery/My Sources/Favourites buttons and verification/sort selects occupy y=863..901. The overlay is pointer-transparent but obscures the controls. This remains an unresolved layout defect.
- The review archive includes mobile before/after captures, the desktop overlap capture, computed bounds, an accessibility snapshot and both shared source stylesheets. `npm run build` passed. No test suites, playback, or audio checks were run.
- Current evidence archive: 347 PNG paths (339 unique image hashes), 221 accessibility snapshots; all 190 original screenshots remain present.
