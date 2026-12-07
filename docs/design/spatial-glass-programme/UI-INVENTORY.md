# UI Inventory

This combines a source census and a capture ledger. It is not an exhaustive runtime mount graph.

The development-only `/dev/material-lab` route is intentionally excluded from production route and capture counts. Its initial current-run evidence and remaining component coverage are recorded in `MATERIAL-LAB-REPORT.md` and `material-lab-evidence/`.

- 41 declared route entries, 35 screen TSX files, 96 component TSX files, 90 stylesheets, and 16 Android/native Kotlin files were counted at source level.
- 137 source/interface records are retained in `UI-INVENTORY.json`; route imports are traced, but conditional component mounts, permissions and all production states are not proven by file presence.
- The evidence manifest has 203 captured state records, 62 route capture entries, 19 settings-section captures, 221 accessibility-tree snapshots and 74 computed-style records.
- The canonical requested-surface checklist has 779 stable-ID items: 50 directly captured, 569 representative-evidence-only and 160 not captured. `UI-STATE-CHECKLIST.json` is authoritative. The archived manifest remains unchanged as historical evidence; its original 48/571/160 summary is recorded there.
- There are 271 Chromium screenshot files, 72 historical comparison PNGs and 4 older native supplemental PNGs (347 paths; 339 unique image hashes). The 72 historical images and 4 older native images are not evidence of the latest frontend.

Direct evidence covers seven theme modes, nine curated accents in Dark and Light, three custom accent samples in both themes, three density modes, Compact/Wide layouts, TV mode, and representative viewport sizes 320x740, 375x812, 812x375, 960x800, 1440x900 and 1920x1080. Browser emulation covers forced colors, increased contrast and reduced motion. These do not amount to a complete responsive, accessibility or interaction audit.

The capture was made before the source commit. The post-commit Vite build hash was compared with the latest capture hash to verify frontend build equivalence. Native Tauri current-build recapture, real stream states, physical controllers, every menu/dialog/hover/focus path, full Broadcast Hub space, credentials/network variants and the full breakpoint matrix remain unverified.

## Current source census (2026-12-07)

The figures above belong to the historical Stage 00 capture baseline. They must not be read as current source counts or current runtime evidence. `UI-INVENTORY.json.currentSourceAudit` records a fresh static census at commit `d343ad3ea34709065e7927bd26975e9f554d88b8` on `v0.6.2` and the route, nested-screen and shared-component records reconciled from that source.

- The router declares 43 route elements: 42 non-development elements including the catch-all, 41 explicit production path patterns, and one development-only Material Lab route.
- There are 37 screen TSX modules: 36 production modules and the development-only Material Lab. These include nested Library and Sources tabs, not only URL routes.
- There are 99 component-directory TSX modules. `design-system/Primitives.tsx` is recorded as a grouped primitive module because it exports seven controls rather than one interface.
- `src/` contains 94 stylesheets and `src-tauri/src/` contains 33 Rust source files.
- The interface inventory now has 147 stable records. Help Centre, nested media/source tabs, Material Lab, GuidedTourHost, SetupChecklist and the grouped design-system primitives are represented. Adding a source record only confirms source and parent-route tracing, not complete production-state coverage.

The current route trace distinguishes aliases from independent screens: `/genres` reuses Discover, `/guide` redirects to `/live`, `/tv-shows` reuses the Series screen family, and `/manage/artwork` reuses Artwork. `AddSource` is defined inline in Sources. The five nested Library/Sources screens are reached through their parent interface and query-tab state. `MaterialLab` exists only in development builds.

The [source route/mount map](SOURCE-ROUTE-MOUNT-MAP.json) traces all 43 route elements and all 99 component TSX modules. Static imports connect 87 components to production route source closures, 10 more to App shell/global source closure, one component is retired (`ZappingOverlay`, replaced by the Broadcast Hub), and one remains unresolved (`PlayerNowNextBar`). This improves route-family ancestry only; source reachability does not prove conditional rendering, runtime use or interaction.

## Register coverage and ownership

Keep findings in their existing authorities. This map records where each requested programme register lives and where its current evidence is incomplete; it does not create a second defect list.

| Register | Current authority | Current coverage boundary |
|---|---|---|
| Frontend, routes and screen inventory | `UI-INVENTORY.json` and this file | Current source counts are recorded separately from the older capture baseline. Conditional mounts and complete state space remain open. |
| Material adoption | `MATERIAL-ROLE-REGISTER.json`, `MATERIAL-SURFACE-INVENTORY.json` | 35 roles are registered; 31 are active at the current source census. Most consumers lack current per-surface runtime evidence. |
| Component adoption | Component records in `UI-INVENTORY.json`, `SOURCE-ROUTE-MOUNT-MAP.json`, and design-system source under `src/components/design-system/` | 447 direct import edges, route source closure for 87/99 modules, App shell/global closure for 10, one retired module and one unresolved module. Conditional runtime mounts, individual primitive exports and usage evidence remain open. |
| Screen and interaction inventory | `UI-INVENTORY.json` and `UI-STATE-CHECKLIST.json` | 779 requested-surface items and 203 historical captured-state records; statuses remain tied to their capture provenance. |
| Visual defects | `VISUAL-REMEDIATION-REGISTER.json` and visual findings in `DEFECT-REGISTER.json` | Findings remain open or partial until matched production evidence satisfies their acceptance criteria. |
| Functional defects | `DEFECT-REGISTER.json` | Existing observations are preserved; source hypotheses and runtime-confirmed defects remain distinct. |
| Missing features and future programme | `UI-INVENTORY.json.candidateMissingInterfaces` and `PROGRAMME-ROADMAP.md` | Candidate interfaces are not a complete Phase 02-04 feature inventory. |
| Integration capability | `docs/INTEGRATION-CAPABILITY-MATRIX.md` | Capability-specific native, security, consent and real-service verification still varies by row. |
| Media compatibility | `docs/SOURCE_MEDIA_ARTWORK_COMPATIBILITY.md`, media parser/playback tests and `docs/release/platform-support-matrix.md` | These authorities cover defined source/artwork and release-platform concerns, not every proposed media family, reader, codec, device output or operation. |
| Platform capability | `docs/release/platform-support-matrix.md`, `docs/INTEGRATION-CAPABILITY-MATRIX.md`, runtime capability code | Advertised, detected, available and actually exercised capabilities need to remain distinct. |
| Architecture opportunities | `PROGRAMME-ROADMAP.md`, `RENDERING-ARCHITECTURE-DECISION.md` and `DEFECT-REGISTER.json` | Hypotheses require source trace or comparative evidence before they become confirmed defects. |
| Accessibility | `ACCESSIBILITY-REGISTER.json`, `UI-STATE-CHECKLIST.json`, captured accessibility snapshots, and defect acceptance criteria | Cross-surface WCAG and input checks are now registered; current dispositions are partial or unverified. Keyboard-only, assistive technology, physical input and full material contrast are not proven by source snapshots. |
| Production verification | `UI-STATE-CHECKLIST.json`, workgroup reports and evidence galleries | Historical captures do not prove the current branch or native behavior. Current-build recapture and state-specific evidence remain required. |

The highest-priority inventory gaps are route-family ancestry, nested and conditional interaction states, verification of the registered accessibility criteria, a current production verification map, and cross-register reconciliation. The material inventory generator preservation issue is resolved and covered by a regression test. Existing integration and media compatibility matrices must be reconciled before expanding them, to avoid duplicate authorities.

The canonical checklist keeps the Movie and Series detail records as directly captured because their item-specific evidence proves those static screens. It downgrades Reduced motion to not captured because the retained closed-drawer image does not verify motion behavior; the image remains listed as related context. The source archive was not rewritten.

Stage 03 adds a source-level geometry census at `GEOMETRY-USAGE-INVENTORY.json`. It records declaration locations and likely visual, functional, or accessibility geometry. It is not a runtime mount inventory and does not mark those declarations as reviewed.

## Stage 03B focused capture

`STAGE-03B-COVERAGE.md` records the current production-preview states captured for visual recovery. This run captured matched before-and-after 1440x900 route screenshots for each of the 35 screen-file families using the same fictional demo library; both contact sheets were reviewed. Eight high-priority families also have focused normal-size review. Shared captures cover the expanded and collapsed sidebar, card context menus, and command palette; the focused set includes a 375x812 Home capture. These are route captures, not an exhaustive interaction-state audit. Stage 00 screenshots and previous-stage evidence are not counted as Stage 03B coverage. Native playback, Android, assistive technology, physical TV input and hardware performance remain unverified.
