# Stage 04A: Premium Production Design Benchmark

Date: 2026-12-05  
Application: Kinora 0.6.2  
Starting source: `255bb96d98b002f5680efa34d4015e119d32e8ae`  
Scope: bounded production benchmark only. No Stage 04B rollout or later-stage implementation.

## Recommendation

**Mineral Smoke** is the provisional environmental direction: warm graphite/mineral surfaces with restrained amber environmental light and a controlled teal accent. Same-layout experiments are in `alternatives/`. Deep Petrol retains too much of the existing teal cast; Graphite Silver is clean but less distinct; Mineral Smoke has the clearest warm/cool separation while keeping content legible. This recommendation is not owner palette approval. Existing profile preferences and custom appearance controls remain the source of truth; no default or saved profile was rewritten.

## Implemented

- Corrected the shared `PageHeader` flex ownership. Titles now retain intrinsic readable width and the right-side controls wrap; at the Recordings route the title measured 162.7 CSS px by 24 px at both 1440x900 and 375x812, with document width exactly 375 px at the narrow viewport. This is a bounded KUI-HDR-001 correction, not the Stage 06 shell rollout.
- Spatial Glass no longer wraps the complete header in a single outlined glass slab. History, page actions, and global system controls form separate groups; search, profile, and clock remain individually placed. The selector is scoped to the Spatial Glass theme. Kinora Classic keeps its existing shell treatment.
- Preserved actual application routes and controls. No mockup route or inactive microphone/assistant/control-centre controls were introduced.

## Evidence

All local captures were made in Playwright Chromium against Vite at `http://127.0.0.1:5199`, 1440x900 CSS pixels unless named mobile. The application theme and route were checked in-page before captures. Runtime was Linux HeadlessChrome 156.0.0.0. On the final Spatial Glass Home capture, computed `.page-header` background/border are transparent, backdrop filter and shadow are `none`; history, page-action, and system-control groups each use a 0.58-opacity surface, 10% text edge, 999px radius, no backdrop filter and a restrained inset/8px shadow. The route coverage includes Home, the Home media-card context menu, Settings Appearance, Kinora Classic, Live TV guide, Recordings, collapsed navigation, TV Box Mode and the notification center. Data was the labelled Kinora demonstration catalogue in the isolated Playwright profile; no external source or real stream URL was fetched.

- Before: `baseline/owner-recordings-header.png` is the owner's supplied 1440x900 Recordings screenshot demonstrating KUI-HDR-001. `baseline/home.png` is the earlier local screenshot; it contains the confirmed contaminated Harbour Lights artwork and is retained only as historical before evidence, never as a clean-art benchmark.
- After: Home (Low Orbit demo artwork), its mounted media-card context menu, Settings Appearance, Settings Kinora Classic, TV Guide, action-heavy Recordings, and notification center are in `after/`.
- Responsive check: Recordings at 375x812 measured 375 px document width and a one-line title; capture in `after/recordings-mobile.png`. `after/sidebar-collapsed.png` records collapsed navigation; `after/live-tv-mode.png` records Live TV in TV Box Mode; `after/notifications-panel.png` records the mounted notification center.
- Design comparisons: `alternatives/` are same-route, same-layout 1440x900 environment explorations made with temporary CSS injection. They are comparison concepts, not final implementation or owner-approved palette states.

The captures show mounted routes and visible states, but do not cover all menu, tooltip, hover, focus, pressed, disabled, loading, error, reduced-motion, or reduced-transparency states. The one attempted Settings capture during initial loading was discarded and replaced with a settled capture.

## Playback and interaction limits

Repository inspection found no deterministic moving-video fixture. The demo player may point at external trailer addresses, which were not opened. No active video playback or compositing was established; no still image is described as video evidence. Player transport, timeline, volume, title/metadata overlay over bright/dark/high-detail moving frames, and playback continuity while opening overlays remain unverified. Context menu, tooltip, motion, control-state, and a recorded interaction sequence were not captured in this pass. These are explicit limitations for owner/reviewer consideration, not passes.

## Programme and findings

- Updated `PROGRAMME-ROADMAP.md` and `DESIGN-STANDARD.md` with Stage 16A/B/C, 17A/B, 20A/B, retained 06B, expanded audio/video/display and voice/assistant requirements, media-family capability investigation, and the programme-wide acceptance contract.
- Preserved the existing 30 open findings. `KUI-HDR-001` remains open pending full desktop/mobile/TV, keyboard/focus and action-heavy route review. The local source correction does not close it.
- Added 22 independent source-reported observations under `stage04aSourceObservations` in `DEFECT-REGISTER.json`, assigned to owning stages. Each awaits source trace/runtime reproduction and is not counted as a runtime defect or added to the 30 open findings. No duplicates were declared closed.
- The original historical 66 findings remain unavailable and unreconciled; none were invented.

## Verification

Passed locally: `npm run guard` (1,032 files), `npm run typecheck`, `npm test` (194 files, 1,489 tests), `npm run test:rust` (exit 0), `npm run build`, and `npm run lint:markdown` after correcting markdown spacing. The frontend tests print expected release-verifier fixture rejection messages while exercising negative fixtures; the suite exits 0. Hosted CI has not yet been checked against the pushed commit and will be recorded separately if available.

## Disposition

Stage 04A implementation evidence is prepared; owner palette approval and independent visual acceptance are pending. Stage 04B remains blocked. No release, image publication, merge, or version change is part of this stage.
