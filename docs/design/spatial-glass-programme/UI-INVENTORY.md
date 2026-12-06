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

The canonical checklist keeps the Movie and Series detail records as directly captured because their item-specific evidence proves those static screens. It downgrades Reduced motion to not captured because the retained closed-drawer image does not verify motion behavior; the image remains listed as related context. The source archive was not rewritten.

Stage 03 adds a source-level geometry census at `GEOMETRY-USAGE-INVENTORY.json`. It records declaration locations and likely visual, functional, or accessibility geometry. It is not a runtime mount inventory and does not mark those declarations as reviewed.

## Stage 03B focused capture

`STAGE-03B-COVERAGE.md` records the current production-preview states captured for visual recovery. This run captured matched before-and-after 1440x900 route screenshots for each of the 35 screen-file families using the same fictional demo library; both contact sheets were reviewed. Eight high-priority families also have focused normal-size review. Shared captures cover the expanded and collapsed sidebar, card context menus, and command palette; the focused set includes a 375x812 Home capture. These are route captures, not an exhaustive interaction-state audit. Stage 00 screenshots and previous-stage evidence are not counted as Stage 03B coverage. Native playback, Android, assistive technology, physical TV input and hardware performance remain unverified.
