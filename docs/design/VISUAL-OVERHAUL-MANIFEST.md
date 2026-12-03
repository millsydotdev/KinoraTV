# Kinora v0.6.2 Visual Design Overhaul: Live Coverage Manifest & Engineering Ledger

**Branch:** `v0.6.2` (Application version strictly preserved at `0.6.2`)
**Approved Direction:** Unified Kinora Synthesis with creative emphasis on Direction B (Intelligent Floating Interface), combining Direction A's theatrical cinema framing, Direction B's sculpted concentric floating geometry, and Direction C's broadcast intelligence.
**Interactive Reference Studio:** `docs/design/phase-1b-studio/` (outside `src/` and `public/`, adding 0 bytes to production bundles).

---

## 1. Reproducible Baseline & Final Verification Record

Recorded on `v0.6.2` (`5906b2e` + pre-existing `v0.6.2` working-tree changes preserved intact):

| Verification Gate | Pre-Phase 2A Baseline | Post-Phase 2F Result | Notes |
| :--- | :--- | :--- | :--- |
| `npm run typecheck` (`tsc -b`) | PASS (`0` errors) | PASS (`0` errors) | Clean TypeScript build |
| `npm run build` (`vite build`) | PASS | PASS (`~1.1s`) | Clean production bundle, zero bloat from `docs/design/` |
| `npm run guard` (`scripts/repo-guard.mjs --all`) | PASS (`902` files) | PASS | Zero em-dashes, zero CSP/IPC/SSRF regressions |
| Phase 2A-2F Targeted Vitest Suites (`10` files) | N/A | PASS (`150+` tests) | Covers theme contrast, force-dark, broadcast tokens, official BBFC/MPA ratings, audio enhancer lifecycle, Home cold-load, Sidebar, CommandPalette, PersistentPlayerDock, PlayerPlayback, and conflict-free Player shortcuts |
| Full Vitest Suite | `178/178` files (`1,375` tests) | `180/182` files (`1,400` tests) | Only 2 failures (`gamepadNav.test.ts`, `inputManager.test.ts`) originated from unrelated concurrent workspace edits at `03:58` and were preserved untouched |
| Rust Tests (`cargo test`) | `293/293` passed | External WIP compile error in `remote_server.rs:5269` | Originated from unrelated concurrent workspace edit to `src-tauri/src/remote_server.rs` at `03:58`; zero Rust files were modified by the visual overhaul |
| Live Browser Production Audit (`http://localhost:5199/`) | `0` console errors | `0` console errors, `0` failed requests | Verified across Desktop Dark/Light+Green (`1440x900`), Compact Tablet (`960x800`), Mobile Portrait (`375x812`), Home, Live TV, Movies, Settings, and Player |

---

## 2. Registered Security Review Backlog (Section 11)

Per Section 11, Parental PIN authentication changes are explicitly separated from the visual overhaul. The following security review item is formally registered for dedicated audit:

- **Item ID:** `SEC-PIN-001`
- **Scope:** Review Parental PIN key derivation (currently salted SHA-256 in `kinora.parental_pin_secure.v1`), attempt-limit enforcement, lockout persistence across reloads/storage clearing, offline brute-force resistance for 4-digit PINs, native secure storage migration options, and command-layer enforcement across keyboard, remote, and future local MCP/AI commands.
- **Status:** Registered; existing profile isolation, PIN hashing, and redaction guarantees remain strictly preserved throughout Phase 2A-2F.

---

## 3. Reconciled Application Coverage Manifest (All 35 Screens + Player + Primitives)

| Ref ID | Phase | Area / Screen / Component | Source Files | Status | Visual / Test Verification |
| :--- | :---: | :--- | :--- | :---: | :--- |
| **F-01** | 2A | Semantic Tokens, Broadcast States & Focus Rings | `src/styles/global.css`, `src/lib/theme.ts`, `src/lib/theme.test.ts` | Complete | 58 contrast tests PASS; Light+Green render proves crimson LIVE independence & dark frosted HD badges over artwork |
| **F-02** | 2A | Official Content Classification Assets | `src/components/AgeRatingBadge.tsx`, `AgeRatingBadge.css`, `AgeRatingBadge.test.tsx`, `Home.tsx`, `StreamingComponents.tsx`, `Movies.tsx`, `ShareModal.tsx`, `Player.tsx` | Complete | 13 tests PASS; MPA `PG` restored, MPA light plate >12:1 contrast, official BBFC SVGs verified in Home Hero, Movies Hero, and Player Identity Bar |
| **F-03** | 2A | Design System Primitives | `src/components/design-system/design-system.css`, `Badge.tsx`, `Select.tsx` | Complete | 13 tests PASS; WCAG AA focus rings (`--focus`), theme-aware pill tabs, broadcast badge tones, `::picker-icon` suppression |
| **F-04** | 2A | Audio Enhancer Lifecycle & Feature Flag Gate | `src/lib/audioEnhancer.ts`, `src/state/playbackContext.tsx`, `src/lib/audioEnhancer.test.ts` | Complete | 11 tests PASS; single `MediaElementAudioSourceNode` reuse, `isFeatureEnabled('audioEnhancer')` gate, automatic `suspend()` on stop |
| **F-05** | 2A | Home Cold-Load Regression Guard | `src/screens/HomeColdLoad.test.tsx` | Complete | 2 tests PASS; zero `mediaServerManager` errors on fresh & demo cold loads |
| **S-01** | 2B | Floating Rounded Sidebar & Header | `src/components/Sidebar.tsx/.css`, `src/components/PageHeader.tsx/.css` | Complete | `1440x900` fits cleanly with zero scrollbar/clipping; compact `761-1100px` locked to `66px` inside `76px` rail (zero overlap); mobile single-row header tightened |
| **S-02** | 2B | Home & Search / Command Palette | `src/screens/Home.tsx/.css`, `src/screens/Search.tsx`, `CommandPalette.tsx` | Complete | Dual top+bottom scrims on `ChannelCard`, single-line channel wordmarks, sculpted `20px` hero with official BBFC mark |
| **P-01..P-12** | 2C | Advanced Player Control Centre, Broadcast Hub & Shortcuts | `src/screens/Player.tsx/.css`, `PlayerNowNextBar.css`, `ZappingOverlay.css`, `QuickChannelDrawer.css`, `ShortcutsModal.tsx`, `PlayerOverlayAndShortcuts.test.tsx` | Complete | 39 Player/Dock tests PASS; live `ResizeObserver` subtitle clearance, sculpted floating non-occluding drawers (`z:80`), fixed inline title+year+BBFC heading, fixed contrast bugs in `PlayerNowNextBar`, all 4 shortcut conflicts fixed (`Shift+H` Cinema Mode, `Shift+L` Live Edge, guarded `C`/`S`) |
| **S-03..S-07** | 2D | Live TV EPG, Recordings, Movies, Series, Detail & Discovery | `LiveTV.css`, `Movies.tsx`, `StreamingComponents.tsx`, `MovieDetail.tsx`, `SeriesBrowse.tsx`, `SeriesDetail.tsx`, `DiscoverScreen.tsx`, `GenreBrowseScreen.tsx` | Complete | Single-row horizontal Live TV category strip (+40px EPG rows), accent-independent crimson Now-line, sculpted EPG frame, official BBFC/MPA marks on Movies & Series heroes |
| **S-08..S-15** | 2E | Audio, Reading, 9 Specialist Hubs, Library, Sources, Settings & Setup | `AudioPlayerBar.css`, `Settings.css`, `MusicScreen.tsx`, `RadioScreen.tsx`, `PodcastsScreen.tsx`, `AudiobooksScreen.tsx`, `BooksScreen.tsx`, `ArchivesScreen.tsx`, `CultureScreen.tsx`, `DocumentariesScreen.tsx`, `EducationScreen.tsx`, `GamingScreen.tsx`, `LanguageScreen.tsx`, `NatureScienceScreen.tsx`, `NewsScreen.tsx`, `SportsScreen.tsx`, `Library.tsx`, `LocalMediaTab.tsx`, `ArtworkLibraryScreen.tsx`, `ViewingHabitsTab.tsx`, `Sources.tsx`, `Settings.tsx`, `Setup.tsx` | Complete | Sculpted floating `AudioPlayerBar` capsule on desktop, Direction B `Settings` navigation vessel with contrast-safe active pill verified in Light+Green |
| **S-16** | 2F | Multiview, Devices/Cast, External Command Boundaries, 10ft TV & Release QA | `LiveMosaicGrid.tsx`, `CastModal.tsx`, `src/lib/commands.ts`, `src/lib/remoteNav.ts`, `src/styles/global.css` | Complete | TV mode focus ring updated from hardcoded red to active `--accent` token; full regression & visual verification completed |

---

## 4. Platform Verification Limitations & Open Notes

- **Verified:** Linux desktop Chromium (`1440x900` Dark & Light+Green, `960x800` Compact Tablet, `375x812` Mobile Portrait), Node/happy-dom Vitest suite, `tsc -b`, `vite build`, `repo-guard`.
- **Platform Limitations (Cannot Be Tested in This Container):** Native Tauri WebKitGTK window smoke test (requires interactive GUI display), physical Android TV / Fire TV hardware APK, physical external AVR/soundbar passthrough.
- **Browser Rendering Note on Native `<select>`:** In headless Linux Chromium, native `<select>` elements can still display a built-in native triangle alongside custom chevron backgrounds despite `appearance: none` and `::picker-icon { display: none; }`. Migrating the remaining native `<select>` elements in `LiveTV.tsx` and `Settings.tsx` to custom accessible `role="combobox"` controls is recommended as a focused follow-up if zero native browser arrow variance is desired across Linux Chromium builds.
