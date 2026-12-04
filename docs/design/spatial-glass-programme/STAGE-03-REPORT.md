# Stage 03 Report

## Scope and implementation

Stage 03 establishes geometry, typography, spacing, icon role guidance, motion, and focus foundations. It does not complete the shared component redesign, menu and overlay redesign, shell redesign, TV Guide redesign, Appearance Studio, or individual experience redesigns assigned to later stages.

- Added independently versioned, sanitized geometry, typography, and motion preferences. Existing color/material schema version 3 is unchanged; new values use the existing profile-scoped preference storage.
- Added five geometry presets, six bounded role overrides, 29 derived semantic radius roles, semantic spacing roles, typography role utilities, tabular numeric roles, and motion tokens.
- Added Appearance controls with reset and live preview. Geometry and typography tokens are applied at the document root and shared production surfaces; motion resolves with operating-system reduced-motion precedence.
- Connected shared titles and Player Control Hub and Broadcast Hub metadata to the typography foundation. Kept density spacing separate from layout width and TV overscan.
- Removed TV card focus scaling, added explicit focus styling for TV and forced colors, corrected material interaction composition, and reduced the mobile media-detail hero minimum height.
- Added a generated source geometry inventory. It enumerates declarations and is not a runtime mount graph.

## Finding dispositions

| Finding | Disposition | Evidence / remaining work |
|---|---|---|
| KUI-GEO-001 | Corrected in shared tokens | Legacy radius aliases resolve from geometry preferences; remaining historical declarations are inventoried. |
| KUI-GEO-002 | Partial | Semantic roles and nested relationships are implemented. Every mounted nested surface was not manually reviewed. |
| KUI-GEO-003 | Corrected in token ownership | Density controls internal spacing; layout mode controls width and overscan. Responsive browser checks passed. |
| KUI-GEO-004 | Corrected in CSS | TV focus no longer scales cards. Browser capture confirms a 4px focus outline and unchanged card bounds. Physical remote/gamepad coverage remains open. |
| KUI-GEO-005 | Partial | Coarse-pointer and TV minimums apply to selected compact controls. Every target across every screen is not verified. |
| KUI-GEO-006 | Partial | Sidebar radii use semantic navigation roles; the full shell redesign remains Stage 06. |
| KUI-GEO-007 | Partial | Hub category labels and metadata scale with a 12px floor; the complete player redesign remains later stages. |
| KUI-GEO-008 | Corrected in CSS | The mobile hero uses a viewport-aware minimum and grows with content. At 375px and 150% text there was no horizontal document overflow. |
| KUI-GEO-009 | Partial | Material state fills and opt-out border/shadow variables are added. Contrast compositing by every surface remains open. |
| KUI-GEO-010 | Partial | The source census contains 10,261 geometry declarations. It is not an exhaustive runtime audit. |

## Verification record

Implementation and verified behavior are separate. The following checks passed on the Stage 03 working tree:

- `npm run typecheck` and production `npm run build` passed. Vite reports existing large chunks above 500 kB, including the main bundle; build succeeds.
- `npx vitest run`: 193 test files and 1,484 tests passed.
- `npm run test:gate` passed, including repo guard, Markdown lint, version/changelog checks, TypeScript, performance-budget unit tests, three timezone suites (66 checks total), Rust fmt/clippy, Rust tests (296 passed, 1 ignored, plus 3 updater-verification tests), and the isolated native M3U smoke (2/2).
- `npm run check:colors` passed with 7,423 records. Exact matching declarations retained their review status; added or changed records are explicitly unverified. 7,011 records remain explicitly unverified.
- `node scripts/geometry-inventory.mjs --check` passed with 10,261 declarations.
- Isolated native smoke against local synthetic fixtures passed 15/15 fresh-start checks and 18/18 playback checks. HLS, AES-128 HLS, direct MP4, pause/resume, volume, stream switching, recovery, DRM refusal, secret redaction, and CSP checks passed. Full-screen entry reported false in this environment. The app used a unique `/tmp/kinora-stage03-20261204` XDG sandbox.
- Production browser captures cover Appearance at 1440x900, 1920x1080, 1024x768, and 375x812 at 150% text; the mobile document width matched the viewport. All five geometry presets were captured. A focused TV-mode card kept its bounds and used a 4px outline. Forced-colors focus resolved to the system `Highlight` color. Operating-system reduced motion resolved to zero transition duration. A Light theme/material computed-style sample was recorded.

## Coverage limits

This stage does not claim a complete frontend runtime audit, WCAG conformance, assistive-technology verification, physical TV/remote calibration, or measured hardware performance. Representative browser captures do not cover every route, overlay, empty/error/loading state, theme/material combination, or artwork contrast case. The source inventory and UI checklist retain those open cases.

The native smoke validates media playback behavior, but it did not change every appearance setting while video or audio was actively playing. Active playback continuity during appearance mutations remains unverified. No audio-playback fixture was available in the native smoke suite. `npm run test:perf-budget` tests the budget evaluator; it is not a measured performance run.

## Evidence and carry-forward

The current local evidence archive and its SHA-256 are recorded in the review ledger after creation. The evidence gallery identifies representative captures and their limits. Remaining color and material findings, full route coverage, active audio/video continuity during appearance changes, native visuals, physical remote/gamepad input, detailed menu/dialog focus, composited contrast, assistive technology, and performance measurement remain open. See the updated defect register, UI inventory, checklist, and generated geometry inventory.
