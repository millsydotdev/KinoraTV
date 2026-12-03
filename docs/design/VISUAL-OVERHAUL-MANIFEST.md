# Kinora v0.6.2 Visual Design Overhaul: Live Coverage Manifest & Engineering Ledger

**Branch:** `v0.6.2` (Application version remains `0.6.2`)
**Approved Direction:** Unified Kinora Synthesis with creative emphasis on Direction B (Intelligent Floating Interface), combining Direction A's theatrical cinema framing, Direction B's sculpted concentric floating geometry, and Direction C's broadcast intelligence.
**Interactive Reference Studio:** `docs/design/phase-1b-studio/` (outside `src/` and `public/`, adding 0 bytes to production bundles).

---

## 1. Reproducible Baseline Record (Pre-Phase 2A)

Recorded on `v0.6.2` (`5906b2e` + pre-existing `v0.6.2` working-tree changes preserved intact):

| Verification Gate | Baseline Result | Notes |
| :--- | :--- | :--- |
| `npm run typecheck` (`tsc -b`) | PASS (`0` errors) | Clean TypeScript build |
| `npm test` (Vitest) | PASS (`178` files, `1,375` tests) | `24.39s` duration |
| `npm run test:rust` (`cargo test`) | PASS (`293` tests: `290` lib + `3` signature verifier) | `3.13s` duration |
| `npm run guard` (`scripts/repo-guard.mjs --all`) | PASS (`902` files checked) | Zero em-dashes, zero CSP/IPC drift |
| Live Browser Cold-Load (`http://localhost:5199/`) | PASS (`0` console errors, `0` failed requests) | Pre-existing `mediaServerManager.getServers` bug already patched to `loadServers()` in `v0.6.2`; guarded with `HomeColdLoad.test.tsx` |

---

## 2. Registered Security Review Backlog (Section 11)

Per Section 11, Parental PIN authentication changes are explicitly separated from the visual overhaul. The following security review item is formally registered for dedicated audit:

- **Item ID:** `SEC-PIN-001`
- **Scope:** Review Parental PIN key derivation (currently salted SHA-256 in `kinora.parental_pin_secure.v1`), attempt-limit enforcement, lockout persistence across reloads/storage clearing, offline brute-force resistance for 4-digit PINs, native secure storage migration options, and command-layer enforcement across keyboard, remote, and future local MCP/AI commands.
- **Status:** Registered; existing profile isolation, PIN hashing, and redaction guarantees remain strictly preserved throughout Phase 2A-2F.

---

## 3. Reconciled Application Coverage Manifest (All 35 Screens + Player + Primitives)

| Ref ID | Phase | Area / Screen / Component | Source Files | Status | Notes |
| :--- | :---: | :--- | :--- | :---: | :--- |
| **F-01** | 2A | Semantic Tokens, Broadcast States & Focus Rings | `src/styles/global.css`, `src/lib/theme.ts`, `src/lib/theme.test.ts` | Done | Accent-independent LIVE/REC/Delayed tokens + Direction B floating tokens + WCAG AA contrast tests |
| **F-02** | 2A | Official Content Classification Assets | `src/components/AgeRatingBadge.tsx`, `AgeRatingBadge.css`, `AgeRatingBadge.test.tsx`, `Home.tsx`, `ShareModal.tsx` | Done | Restored MPA `PG`, added high-contrast MPA light plate on dark/force-dark surfaces, replaced plain text chips on Home Hero & Share Modal |
| **F-03** | 2A | Design System Primitives | `src/components/design-system/design-system.css`, `Badge.tsx`, `Select.tsx` | Done | Unified focus rings (`--focus`), theme-aware pill tabs, broadcast badge tones, single-caret `::picker-icon` suppression |
| **F-04** | 2A | Audio Enhancer Lifecycle & Feature Flag Gate | `src/lib/audioEnhancer.ts`, `src/state/playbackContext.tsx`, `src/lib/audioEnhancer.test.ts` | Done | Single `MediaElementAudioSourceNode` reuse, `isFeatureEnabled('audioEnhancer')` gate, automatic `suspend()` when playback stops |
| **F-05** | 2A | Home Cold-Load Regression Guard | `src/screens/HomeColdLoad.test.tsx` | Done | Verifies clean cold-load rendering and official hero rating mark |
| **S-01** | 2B | Floating Rounded Sidebar & Header | `src/components/Sidebar.tsx/.css`, `src/components/PageHeader.tsx/.css` | Pending | Refine concentric geometry, remove 1440x900 clipping/scrollbar, validated compact auto-collapse, single-row mobile header |
| **S-02** | 2B | Home & Search / Command Palette | `src/screens/Home.tsx/.css`, `src/screens/Search.tsx`, `CommandPalette.tsx` | Pending | Fix 2-line channel title wrapping in Live TV Right Now, elevate floating Direction B depth, keep own-state search input |
| **P-01..P-12** | 2C | Advanced Player Control Centre & Overlay Controller | `src/screens/Player.tsx/.css`, `PersistentPlayerDock.tsx`, `ZappingOverlay.tsx`, `PlayerNowNextBar.tsx`, `QuickChannelDrawer.tsx`, `StreamTelemetry.tsx` | Pending | Deterministic 6-layer z-index controller, live `ResizeObserver` subtitle clearance, non-occluding drawers, 30-state Broadcast Hub, 11 bespoke submenus, full shortcut conflict resolution (`Shift+H`, `Shift+L`, guarded `C`/`S`) |
| **S-03..S-07** | 2D | Live TV EPG, Recordings, Movies, Series, Detail & Discovery | `LiveTV.tsx/.css`, `Recordings.tsx/.css`, `Movies.tsx`, `MovieDetail.tsx`, `SeriesBrowse.tsx`, `SeriesDetail.tsx`, `DiscoverScreen.tsx`, `GenreBrowseScreen.tsx` | Pending | Single-row compact EPG controls, proportional guide refinement, official ratings everywhere, detail polish |
| **S-08..S-15** | 2E | Audio, Reading, 9 Specialist Hubs, Library, Sources, Settings & Setup | `MusicScreen.tsx`, `RadioScreen.tsx`, `PodcastsScreen.tsx`, `AudiobooksScreen.tsx`, `BooksScreen.tsx`, `ArchivesScreen.tsx`, `CultureScreen.tsx`, `DocumentariesScreen.tsx`, `EducationScreen.tsx`, `GamingScreen.tsx`, `LanguageScreen.tsx`, `NatureScienceScreen.tsx`, `NewsScreen.tsx`, `SportsScreen.tsx`, `Library.tsx`, `LocalMediaTab.tsx`, `ArtworkLibraryScreen.tsx`, `ViewingHabitsTab.tsx`, `Sources.tsx`, `SourcesMasterDiscovery.tsx`, `SourcesPersonalTab.tsx`, `SourcesTechnicalTab.tsx`, `Settings.tsx`, `Setup.tsx`, `AudioPlayerBar.tsx` | Pending | Dedicated matte wells for audio/radio, consistent Direction B surface rhythm, zero hardcoded providers |
| **S-16** | 2F | Multiview, Devices/Cast, External Command Boundaries, 10ft TV & Release QA | `LiveMosaicGrid.tsx`, `CastModal.tsx`, `src/lib/commands.ts`, `src/lib/remoteNav.ts`, `src/lib/voiceAndAgent.ts` | Pending | Full multi-viewport visual regression, native Tauri/WebView verification notes, security/a11y/perf checks |

---

## 4. Platform Verification Limitations Log

- **Tested in Phase 2A:** Linux desktop Chromium (`1440x900`, `375x812`), Node/happy-dom Vitest suite, native Linux Rust test suite.
- **Not Yet Tested (Scheduled for Phase 2F where available):** Native Tauri WebKitGTK runtime smoke test, Android TV / Fire TV hardware APK, physical external AVR/soundbar passthrough.
