# Workgroup 01 - independent repository reconciliation

**Review date:** 2026-12-07
**Repository:** `millsydotdev/KinoraTV`
**Branch / application:** `v0.6.2` / `0.6.2`
**Verified baseline:** `4cb0122aeea3a3be6ef470bfb3f3d8509623e87f` (local `HEAD` equals freshly fetched `origin/v0.6.2`)
**Latest source-code commit:** `dc31a9a40394e87edc35e1941b6136cd3a0dafbf`; later commits through the verified baseline only update programme and inventory documentation.

This is a current-source reconciliation, not independent acceptance. It preserves existing stage IDs, historical evidence, package findings, and the inaccessible original 66-finding report. Findings remain in their existing registers.

## Method and limits

The review reconciled the current branch with the UI/source census, screen-state checklist, material role and declaration registers, visual and functional defect registers, stage/package reports, integration capability matrix, media compatibility matrix, platform support matrix, native smoke report, and current source for material resolution, the shared Card, Home setup banner, and guided-tour host. It also checked the ancestry of independent checkpoint `538dbb3acc1d068479cf7ae76d81e30e1e4fdbc0`; that checkpoint is an ancestor of this branch.

A fresh production-preview browser run used `http://127.0.0.1:5199` in isolated Playwright context `kinora-wg01-baseline`. It deferred setup only inside that isolated context, launched the existing Getting Started tour, captured desktop and mobile tour states, read their computed styles, and checked browser console errors. No real profile, source, credential, media service, or personal data was used. The browser reported zero errors and warnings for this run. This does not verify native rendering, physical inputs, assistive technology, or all conditional application states.

## Current source inventory

`UI-INVENTORY.json` currently records the source census at `d343ad3`, the latest code baseline before the documentation-only commits. Its counts remain the current counts at `4cb0122`:

| Surface | Current inventory |
|---|---:|
| Router declarations | 43, including 1 development route |
| Production route elements | 42 including the catch-all; 41 explicit production path patterns |
| Screen modules | 37, including 1 development-only Material Lab module |
| Component-directory TSX modules | 99 |
| Relative component import edges | 447 across 97 of 99 modules |
| Frontend stylesheets | 94 |
| Rust source files | 33 |
| Interface records | 147 |
| Canonical requested-surface checklist | 779 items |
| Historical captured-state records | 203 |

The source inventory distinguishes route aliases, nested Library/Sources tabs, the development-only Material Lab, and inline Add Source UI. It does not prove conditional mounts or runtime reachability. `ZappingOverlay` is intentionally retired and replaced by the Player Broadcast Hub, with a player test covering the retired behavior. `PlayerNowNextBar` has no production importer and only isolated component tests; its intended product disposition remains open. Direct import edges are not proof that a component is rendered.

The source-to-route closure is now recorded in `SOURCE-ROUTE-MOUNT-MAP.json`: 43 route elements (41 explicit production paths including the `/guide` redirect, one development-only Material Lab route, and one fallback); 87 of 99 component modules are transitively reachable from a production route source; 10 more are reachable from App shell/global sources; `ZappingOverlay` is retired; and `PlayerNowNextBar` is the sole unresolved unreferenced component. This resolves static route-family ancestry, but not conditional mount rules, dynamic capability paths, or runtime reachability.

## Existing register map

| Required register | Existing authority | Reconciliation |
|---|---|---|
| Frontend and route inventory | `UI-INVENTORY.json`, `UI-INVENTORY.md`, `SOURCE-ROUTE-MOUNT-MAP.json` | Route-family source closure and module disposition are mapped; conditional mount and runtime reachability remain partial. |
| Material adoption | `MATERIAL-ROLE-REGISTER.json`, `MATERIAL-SURFACE-INVENTORY.json` | 35 roles: 6 runtime-verified, 20 integrated but runtime-unverified, 5 partial, 4 prepared for future. The declaration census has 4,242 candidates, of which 1 is individually reviewed. |
| Component adoption | Component records in `UI-INVENTORY.json`; `SOURCE-ROUTE-MOUNT-MAP.json` | 447 direct import edges, 87 route-reachable components, 10 App-shell/global components, one retired component and one unresolved component are recorded; individual primitive exports, conditional mounts and runtime ownership remain open. |
| Screen and interaction inventory | `UI-INVENTORY.json`, `UI-STATE-CHECKLIST.json` | 779 canonical items and historical evidence are retained; evidence provenance is explicit. |
| Visual defects | `VISUAL-REMEDIATION-REGISTER.json`, visual items in `DEFECT-REGISTER.json` | Existing findings remain authoritative. This reconciliation adds KUI-AUD-015 for the current rendered tour treatment. |
| Functional defects | `DEFECT-REGISTER.json` | Corrected, partial, source-risk, and open findings are separated; the original independent 66 remain unavailable and unreconciled. |
| Missing features and future work | `candidateMissingInterfaces` in `UI-INVENTORY.json`, `PROGRAMME-ROADMAP.md` | Candidate interfaces and roadmap stages exist; the expanded Phase 01 workgroups are mapped below without renumbering stages. |
| Integration capability | `docs/INTEGRATION-CAPABILITY-MATRIX.md` | Existing capability rows are preserved; adapters, browser previews, local tests, and live services remain distinct evidence levels. |
| Media compatibility | `docs/SOURCE_MEDIA_ARTWORK_COMPATIBILITY.md`, `docs/release/platform-support-matrix.md` | Existing media and platform matrices remain the authorities; they do not prove every codec, reader, device output, or operation. |
| Platform capability | `docs/release/platform-support-matrix.md`, `docs/INTEGRATION-CAPABILITY-MATRIX.md` | Advertised, detected, available, and exercised capabilities remain separate. |
| Architectural opportunities | `PROGRAMME-ROADMAP.md`, `RENDERING-ARCHITECTURE-DECISION.md`, `DEFECT-REGISTER.json` | Hypotheses remain hypotheses until source trace or comparative evidence confirms them. |
| Accessibility and input | New `ACCESSIBILITY-REGISTER.json`; per-screen scope remains `UI-STATE-CHECKLIST.json` | Cross-surface criteria are now listed with stable IDs and explicit verification limits. Current dispositions are 8 partial and 5 unverified, not a conformance claim. |
| Production verification | `UI-STATE-CHECKLIST.json`, stage evidence, `NATIVE-SMOKE-RESULTS.md` | Browser and native evidence are kept separate; native smoke was skipped when its isolated fixture was offline. |

## Independent review targets reconciled

| Review target | Current source evidence | Disposition |
|---|---|---|
| Material presets, roles, defaults, and constraints | `src/lib/material.ts` has 11 presets and 35 registered surfaces. The Spatial defaults remain content 0.94, Settings 0.87, dialog 0.88, and tour guidance 0.76. The per-surface floors include content 0.84 and Settings 0.86; they are not a universal opacity floor. Dense role blur scale is 0. The register has 31 connected roles, of which only 6 have runtime-verified evidence. | Reconciled. These values are configuration constraints, not proof of good composition. Preserve and investigate in Workgroups 02-05. |
| Selective optical effects and CSS precedence | `src/styles/global.css` contains material composition selectors, explicit high-contrast/fallback overrides, and `!important` rules. Material composition remains CSS over semantic DOM. | Source-confirmed; cascade, compositing and platform behavior still need full mounted-surface review. Do not treat every `!important` as a defect without tracing its accessibility/fallback purpose. |
| Duplicate component systems | Legacy `.btn` and design-system button classes coexist; shared Card is used alongside legacy card surfaces; custom dialogs and overlays remain alongside primitives. | Source-confirmed architecture debt. Consolidation must preserve semantic controls, API behavior, and cinematic exceptions. |
| Home setup banner material ownership | `HomeLiveTvSetupBanner` uses shared `Card` with `variant="surface"`; `Card` applies `material-surface` and the registered `content` role. Banner CSS now uses the geometry token and a narrow accent marker; it does not independently paint its main background, border, or shadow as claimed at the older review point. | Earlier finding is stale in that form. The current content role is registered but marked runtime-unverified; its role suitability and rendered states remain open in the material matrix. No isolated cosmetic defect was added. |
| Guided-tour architecture | The host now uses the `tourGuidance` role, target-derived corner radius, 380px default / 320px side callout widths, actual callout measurement, `ResizeObserver`, route/scroll/resize handling, stable step IDs, resumable statuses, and explicit information/explore/navigate/activate policies. Its MutationObserver still observes body subtree child changes and selected attributes. The SVG spotlight still uses a single cutout, a 40% scrim, an accent stroke/glow, and a pointer-transparent overlay. | Several original source claims (68% scrim, fixed 300px panel, fixed target radius, cleared completion) are outdated. Current source and rendered evidence still show a broad dim, accent-led ring, one-target focus, and anchored-card presentation. `KUI-AUD-015` records the present visual gap; multiple tour presentation modes and full input/accessibility validation remain open. |
| Additional functional integrity targets | Clipboard failure reporting, Watchlist/Favourites action labels, progress normalization, reader preference profile scope, and GenreCard portrait geometry have existing remediation entries. The lifecycle helper no longer treats unverified HLS/audio as playable but has no production caller. | Corrections are recorded in the defect register and onboarding ledger. The relevant limits remain: no native clipboard/live OAuth or real playback verification; `GenreCard` portrait has no production caller; broad overlay focus/Back ownership remains source-trace-pending. |
| Original independent 66 findings | The original finding files are unavailable. The current defect register contains other historical IDs and does not reconstruct them. | Blocked/unreconciled. Do not fabricate or relabel other defects as those 66. |

## Current rendered tour evidence

The current production-preview captures are in `onboarding-phase01-evidence/`:

- `wg01-current-tour-1440x900.png`
- `wg01-current-tour-375x812.png`

At 375x812 the target button measures 44x44px. The callout is at x=12, y=67, and measures 351x338px. Computed callout values were a 16px radius, 0.76 alpha, `saturate(1.26) blur(22px)`, and z-index 202. The target ring computed to the current accent color with a roughly 3px animated stroke; the full-viewport shade computed to 40% black. The SVG overlay has `pointer-events: none`, so it does not itself block target input. The accessibility snapshot exposed a labelled Guided tour region, a Tour progress progressbar, heading, and polite live description. Browser console errors and warnings were zero.

This demonstrates current browser rendering and several useful semantics. It also confirms that the treatment still depends strongly on overall dimming and an accent ring, while the screen behind the tour is difficult to read. It is not evidence of keyboard-only completion, screen-reader usability, remote operation, native composition, reduced-transparency behavior, or successful activation of every tour target.

## Workgroup 01 disposition

**Partial, in progress.** The repository has extensive existing inventories and evidence, and this reconciliation updates stale claims at the present source baseline. Static route-family ancestry is now mapped, but conditional state coverage, current verification coverage, accessibility outcomes and cross-register reconciliation remain incomplete. The original 66 findings are unavailable and remain unreconstructed. Native/physical and assistive input evidence is also incomplete. Workgroup 02 rendering research remains the next dependency before substantial onboarding or tour visual implementation.

## Current first-run verification addendum (2026-12-07)

The latest published source commit is `f15f1c3317cfaa0df5a05c19bbcc5812a24f54c3`, which follows this report's `4cb0122aeea3a3be6ef470bfb3f3d8509623e87f` baseline through documentation-only commits. A fresh isolated Chromium run captured first-run `/setup` at 780x966. The complete run record and evidence hashes are in `UI-STATE-CHECKLIST.json` and `onboarding-phase01-evidence/README.md`.

The document width equals the viewport and the browser reports zero console errors and warnings. The Sample Preview button overlaps the Music & Radio card by 105.296875x38 CSS pixels, including part of the label. This is recorded as `KUI-AUD-016`; the source currently positions the preview absolutely at 50% of the welcome region and only hides it at widths up to 600px. Keyboard, touch, alternate responsive widths, TV layout, native rendering and assistive technology were not verified. KUI-INV-002 is partial after this single direct current-source record; Workgroup 01 remains partial overall.
