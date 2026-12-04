# Stage 03B Visual Design Recovery Report

Date: 2026-12-04

Repository: `millsydotdev/KinoraTV`

Branch: `v0.6.2`

Starting commit: `a8b7985a628a1c5e8f94e0172deaddc9576f3d31`

Application version: `0.6.2`

Stage 03 remains unaccepted. This report records implementation evidence for independent review; it does not claim independent acceptance and does not start Stage 04.

## Product appearance

`Spatial Glass` is the first theme preset and default for newly created preference records. It coordinates a slate environmental palette, teal primary action and navigation, muted amber secondary accent, selective translucent materials, surface-specific opacity, refined geometry, default type scale and motion. New profile defaults use `slate`, `teal`, `#0b7d74`, the Spatial material configuration and immersive appearance settings.

`Kinora Classic` is the second complete preset. It applies the established dark, graphite and red identity with opaque matte materials and the same refined geometry, typography and motion defaults. The former `kinora-default` preset ID and former red theme data remain in the preset register for existing references and saved appearances.

The appearance cards apply palette, material, geometry, typography and motion in one React event. The event does not change text size, density, reduced motion, reduced transparency, or unrelated user preferences. Existing saved preferences are still loaded and sanitized as before; the new defaults apply only when no saved value exists. Existing users have a visible Apply look action for either preset. Current-look matching compares the complete applied preference set, so custom profiles do not appear to match by accent alone.

The first Appearance view now leads with the two complete looks. Manual theme, material, geometry, type, motion and layout controls remain available behind a native `Fine-tune` disclosure; detailed material controls remain behind their own disclosure. The previews use the real preset palette values and show a navigation rail and content surface rather than a colour-only swatch.

## Confirmed visual corrections

| Finding | Evidence and correction | Status |
|---|---|---|
| `LOCAL-APPEARANCE-PRESET-ONLY-PALETTE` | Before/after Settings captures show the missing complete appearance choices. Spatial Glass is now the current new-profile look; Classic is one action away. | Corrected for product presets |
| `LOCAL-APPEARANCE-SETTINGS-HIERARCHY` | Settings Appearance leads with complete looks and keeps manual customization behind progressive disclosure. | Improved in benchmark scope; other Settings categories remain unaudited |
| `LOCAL-HOME-MOBILE-HERO-ACTIONS` | At 375x812 the add action wrapped and left an oversized empty surface. The mobile action group now stays on one row. The captured group measures 285px in a 375px viewport, and document width remains 375px. | Corrected |
| `LOCAL-CONTEXT-MENU-TRANSFORM-OFFSCREEN` | Card menus were fixed-position children of transformed rails. The shared menu now portals to `document.body`, clamps its measured dimensions with an 8px viewport inset and has a constrained small-viewport size. It also uses the registered `contextMenu` material role. | Corrected; focused test and Spatial/Classic production captures |
| `LOCAL-TV-REMOTE-HINT-OVERLAP` | Current `/news` TV Box Mode capture shows the search row ending at y=843.61 and the remote hint beginning at y=852 at 1440x900. | Corrected; removed from open findings |

No other source declaration was classified as a rendered defect merely because it exists in an inventory.

## Original geometry finding identifiers

The Stage 03 report now retains the reviewer's original meanings for KUI-GEO-001 through KUI-GEO-010. Stage 03's displaced observations remain under KUI-GEO-011 through KUI-GEO-017.

| ID | Original finding | Current status | Remaining stage |
|---|---|---|---|
| KUI-GEO-001 | Multiple unrelated corner-radius systems | Partial | 04, 06, 10-20 |
| KUI-GEO-002 | Shared button geometry and overly small default radius | Partial | 04 |
| KUI-GEO-003 | Player Control Hub compact icon buttons and very small labels | Open | 12 |
| KUI-GEO-004 | Mobile detail hero 600px minimum-height problem | Corrected in implementation | 10, 22 |
| KUI-GEO-005 | Inconsistent sidebar corner geometry and spacing | Partial | 06 |
| KUI-GEO-006 | Material composition important-declaration conflicts | Partial | 04, 23 |
| KUI-GEO-007 | Excessive TV focus scaling and coloured shadows | Corrected in implementation | 22 |
| KUI-GEO-008 | Inconsistent independently declared motion durations and easing | Partial | 23 |
| KUI-GEO-009 | Typography personalisation is inadequate | Partial | 17, 23 |
| KUI-GEO-010 | Actual composited contrast of translucent material foregrounds | Open | 23 |

The complete 17-row geometry register contains severity, evidence status, production component, required verification, blocker and closure criteria in `DEFECT-REGISTER.json`. It preserves the historical meanings and does not treat declaration census output as visual proof.

## Material role register

The register still has 34 roles: 4 fully integrated and runtime verified, 22 integrated but runtime unverified, 4 partially integrated and 4 prepared for future interfaces. This run does not raise those counts based on preview elements. The production card context menu now declares the registered `contextMenu` material role; its runtime status remains unverified in the full role matrix pending per-consumer and accessibility fallback review.

| Remaining role work | Assigned stage |
|---|---|
| Media cards | 04, 07, 10 |
| TV Guide information | 08 |
| Player information | 11, 12 |
| Expanded audio | 13 |
| Submenus and bottom sheets | 05 |
| Assistant workspace | 19 |
| Global Control Centre | 20 |

The ZIP contains the full `MATERIAL-ROLE-REGISTER.json`. It records every role's stable ID, role type, actual consumer, selector, current status, rendering context, fallback and customization behavior.

## Colour and geometry review

The current colour inventory contains 7,471 declarations/literals: 400 manually reviewed, 8 confirmed fixed exceptions and 7,063 explicitly unverified. Previous review states were carried only for exact source matches using file, selector, property, value, colors and source kind. Three newly inventoried records remain unverified. No filename-based mass review was used. The review guard covers all 7,471 current IDs.

The geometry inventory contains 10,330 declarations. It remains a source census and does not classify entries as visual defects or individually reviewed declarations. The relevant CSS changes were followed by regenerating and checking both inventories.

The independent reviewer's original 66 finding files were not available in the supplied repository context. Their contents remain unclassified and are not reconstructed.

## Visual evidence and capture scope

The local archive contains matched before-and-after 1440x900 route captures for all 35 screen-file families, separate baseline and Spatial route contact sheets, plus focused captures: Spatial Glass and Kinora Classic Home and Settings, expanded and collapsed sidebar states, 375x812 Home, Spatial and Classic card context menus, Classic command palette, Settings fine-tune, `/news` TV Box Mode, Live TV guide, Movies browse, Movie Detail, Series Browse and Series Detail. The same fictional demo library and isolated browser context were used; the baseline worktree used the original dark/red defaults. No provider credentials or real stream URLs were copied or accessed.

The complete route-by-route coverage status is in `STAGE-03B-COVERAGE.md`. This run captured matched baseline and current production-preview screenshots for each of the 35 screen-file families and reviewed both contact sheets for visibly empty, loading, broken or misrouted screens. Eight high-priority screen families also have larger focused screenshots. This does not audit every interaction state on those screens. The route register explicitly marks aliases, deep routes and conditional interfaces that remain uncaptured.

Matched before/after route captures use the same 1440x900 viewport and fictional sample library. Focused Spatial and Classic captures are direct production renders from the local Vite production preview. The archive manifest records screenshot hashes, viewport, preferences, resolved CSS values, build and source provenance. The screenshot set includes no native Tauri or Android capture.

## Playback, accessibility and performance

Appearance changes were not performed during active video or audio playback. Playback position, queue identity, player identity and stream-session continuity therefore remain unverified. The local quality gate skipped isolated native smoke because the debug binary or fixture server on port 18765 was offline.

The narrow Home screenshot and DOM measurements verify no document overflow at 375px and that the hero action group stays within the viewport. This is not a full responsive review. Keyboard focus and the browser's native disclosure activation were observed, but this run did not audit large text, forced colours, increased contrast, reduced-transparency contrast, assistive technology, all touch targets or physical remote/gamepad use. No accessibility-conformance claim is made.

The production build reports bundled chunks above 500kB, including the 1,645.25kB primary JavaScript chunk. No rendering, scrolling, memory or hardware performance measurement was performed. Existing performance-budget unit tests passed, but they are not device measurements.

## Outstanding work and acceptance status

`DEFECT-REGISTER.json` now has 16 structured open findings. Each row records the original finding, severity, status, evidence status, affected production component, assigned stage, required verification, remaining blocker and closure criteria. The repaired News overlap is no longer marked open. Interaction-state coverage, active playback continuity, and native/hardware/accessibility/performance evidence remain open. The route capture matrix is complete for the 35 screen-file families, while aliases, deep routes and conditional states remain listed as not captured.

Stage 01 and 01B remain conditionally accepted as engineering foundations. Stage 02 and 02B remain conditionally accepted as material foundations. The Stage 02B archive checksum remains recorded in the ledger. Stage 03 remains unaccepted. Stage 04 is not started. Only the independent reviewer may change acceptance status.

## Verification, archive and publication

The local quality gate passed after the final source edits; isolated native runtime smoke remained skipped because its debug binary or fixture server was offline. Hosted CI run `47433462524` passed 8 of 9 jobs. The macOS x64 package compiled but DMG bundling failed when `hdiutil` could not eject a temporary disk image (`Resource busy`). Hosted Docker build and validation run `47433462613` passed; GHCR publishing was skipped for this branch. The review archive is `.local/stage03b-20261204/Kinora-v0.6.2-Stage-03B-Visual-Recovery-Review.zip`; its checksum is in the adjacent `.zip.sha256` sidecar. See `STAGE-03B-TEST-RESULTS.md` for the full record. Public `README.md` remains unchanged. The application version remains `0.6.2`. This report does not claim Stage 03B acceptance or Stage 04 readiness.
