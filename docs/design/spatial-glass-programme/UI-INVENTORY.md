# UI Inventory

This combines a source census and a capture ledger. It is not an exhaustive runtime mount graph.

- 41 declared route entries, 35 screen TSX files, 96 component TSX files, 90 stylesheets, and 16 Android/native Kotlin files were counted at source level.
- 137 source/interface records are retained in `UI-INVENTORY.json`; route imports are traced, but conditional component mounts, permissions and all production states are not proven by file presence.
- The evidence manifest has 203 captured state records, 62 route capture entries, 19 settings-section captures, 221 accessibility-tree snapshots and 74 computed-style records.
- The standalone requested-surface checklist has 779 items: see exact status counts in `UI-STATE-CHECKLIST.json`. The archive also retains a second manifest inventory with a status-count discrepancy; both are preserved and called out.
- There are 271 Chromium screenshot files, 72 historical comparison PNGs and 4 older native supplemental PNGs (347 paths; 339 unique image hashes). The 72 historical images and 4 older native images are not evidence of the latest frontend.

Direct evidence covers seven theme modes, nine curated accents in Dark and Light, three custom accent samples in both themes, three density modes, Compact/Wide layouts, TV mode, and representative viewport sizes 320x740, 375x812, 812x375, 960x800, 1440x900 and 1920x1080. Browser emulation covers forced colors, increased contrast and reduced motion. These do not amount to a complete responsive, accessibility or interaction audit.

The capture was made before the source commit. The post-commit Vite build hash was compared with the latest capture hash to verify frontend build equivalence. Native Tauri current-build recapture, real stream states, physical controllers, every menu/dialog/hover/focus path, full Broadcast Hub space, credentials/network variants and the full breakpoint matrix remain unverified.
