# Stage 01B: Independent colour architecture corrections

**Branch:** `v0.6.2`
**Starting commit:** `46c28aa265e03bae224582e05454a7573239c187`
**Application version:** `0.6.2`
**Implementation commit:** `29ac5c2761679d001bd5381b95f9157e9ac4db8b`
**Review status:** implementation complete for KUI-COL-001 through 004 and 006; KUI-COL-005 is partially complete. Stage 01 remains pending independent review.

## Outcome

The appearance resolver now treats the accessible foreground as a choice among near-black, black and white for each resolved fill. Derived hover and pressed colours clamp their interpolation to the supported range. Contrast tests cover #777777 and neighbouring greys, a regular sRGB sample, the curated accent/theme matrix, role fills and the separate cinema palette. These are resolver checks, not a claim that every component or composited artwork state meets WCAG.

Appearance version 2 adds seventeen independently adjustable accent roles with inherited Balanced defaults, per-role reset and reset-all controls. Minimal, Balanced, Immersive and Custom now produce distinct semantic tokens consumed by navigation, actions, TV guide selection, progress, sliders, focus, palette surfaces, glass edges/highlights, cinema controls, menus, dialogs and notices. Accessibility-sensitive foregrounds remain contrast resolved.

The companion accent distinguishes Automatic, Inherited and Custom states. Automatic shows the resolved companion and affects supporting action edges and tint roles. Immersive derives a restrained companion tint; an explicit environmental colour takes precedence. OLED keeps a black canvas for automatic tint. Applying a preset clears custom role and tint overrides and exits System mode. The preset indicator checks those overrides before reporting a match.

The `.force-dark` context now redeclares theme aliases locally, including surface, text, interaction, glass, selection, status, shadow and cinema action roles. This prevents aliases computed on the root from retaining Light-theme values inside player and cinema descendants.

## Findings

| Finding | Root cause | Correction | Status and limitation |
|---|---|---|---|
| KUI-COL-001 | The resolver only compared white with `#111318`; both fail on `#777777`. Derived hover and pressed fills reused the base ink, and the old dark pressed mix used a negative amount. | Added pure black as a candidate, independently resolves each derived fill, and clamps OKLCH mixing. | Corrected. Before/after `#777777` hover and pressed captures show readable black ink. Composited artwork and all controls remain outside the resolver test's proof. |
| KUI-COL-002 | Custom was a fixed mixture and did not expose working per-role controls. | Version 2 role overrides, inherited defaults, reset controls and production consumers across the listed roles. | Corrected in code and tests. Complete physical remote navigation was not exercised. |
| KUI-COL-003 | Companion accent had few consumers, and Automatic displayed a saved custom accent fallback. | Added distinct source modes, actual resolved value display, reset to Automatic, and semantic consumer roles. | Corrected. Current `/sources` button hover changes its resolved secondary action edge from `#948475` (automatic) to `#718a87` (custom `#0b7d74`); screenshots and computed comparison are included. |
| KUI-COL-004 | Automatic Immersive tint was calculated but only applied when an explicit tint existed. | Automatic companion tint now applies to supporting surfaces; explicit tint wins and OLED automatic mode preserves black. | Corrected in resolver and current production browser captures. Physical display behavior was not tested. |
| KUI-COL-005 | Generated filename/context classifications were presented as if individually reviewed. | Inventory records now distinguish automatic candidates from review status; a committed explicit ID baseline rejects new unreviewed declarations. High-impact declarations touched here are recorded with rationale. | Partial. Existing candidates that were not inspected remain `unverified consumer`; this report does not call all inventory records migrated or reviewed. |
| KUI-COL-006 | Several aliases inherited already computed values from the root instead of resolving against `.force-dark` local values. | Added context-local cinema aliases and resolver tokens for roles and surface families; captured root and forced-dark computed properties in Chromium. | Corrected for the audited aliases and current captured context. Detached native WebKit portals and every listed component state were not individually sampled. |

## Current-run visual evidence

The local evidence package is `Kinora-v0.6.2-Stage-01B-Colour-Corrections-Review.zip`. It contains screenshots captured from a Vite production preview of the current build in Chromium, route contact sheets, Appearance-state captures, computed context styles, source/build provenance and this report. The evidence uses only the fictional sample catalogue. It contains no connected-source address or credential.

Current-build captures include custom `#777777`, hover and pressed states, Minimal/Balanced/Immersive, explicit environmental tint, automatic and custom companion colors, an individual Custom role override, preset application, System mode in emulated Light and Dark, 31 representative desktop route screenshots, Appearance/Home/Live/News accessibility snapshots, a 390px mobile News view, a TV-mode News view, official rating marks and semantic broadcast status. The notifications panel is captured open as one representative overlay. The News overlap check was possible without an active audio session only; its audio-player-active condition remains unverified.

## Inventory and later-stage boundaries

The refreshed inventory contains **6,930** declarations/literals: 597 manually reviewed declarations, 8 confirmed legitimate fixed exceptions and 6,325 unverified consumers. Automatic category labels are discovery candidates only. The explicit baseline lists each current record; unverified entries remain explicitly unverified and any new record fails `npm run check:colors` until it is classified and listed. Three prior opacity risks remain source-level observations: Broadcast Hub at 92%/94%, Media Context Menu at 96%, and Audio Player Bar at 92%. The video-player fixed-opacity panels are also recorded in the Stage 02 boundary table in `COLOUR-EXCEPTIONS.md`. Their material design is deferred; this stage does not add global opacity, blur or saturation controls.

## Verification and limits

`npm run test:gate` passed after source and documentation changes: 1,462 frontend tests passed, 296 Rust tests passed and 1 Rust test was ignored; TypeScript, formatting, Clippy, markdown lint, repository guard, version/changelog checks and timezone runs passed. `npm run doctor` passed all listed toolchain checks, `npm audit` reported 0 vulnerabilities, `npm run check:colors` covered 6,930 inventory records, and isolated native `fresh` smoke passed 15/15 checks in a unique temporary XDG directory. The release verifier emitted expected negative-fixture failures during its test suite; those assertions passed and the full quality gate exited successfully. Remote CI is checked after the authorized push and recorded in the evidence manifest.

The existing UI checklist records 50 directly captured states, 569 representative-only states and 160 uncaptured states out of 779 requested surfaces. This Stage 01B pass adds 31 current production route captures and representative mobile, TV, overlay and Appearance states; it does not close the broader checklist. The original independent 66 finding files remain unavailable and unclassified.

Preference tests cover missing/invalid appearance values, role clamping and valid `themeMode` precedence; browser captures demonstrate preset application and System appearance changes. Profile switching, appearance import/reset, media playback continuity, live News audio overlap, every detached dialog/portal, native current-build screenshots, screen-reader behavior, physical TV/controller input, forced-colors behavior in a native OS, and exhaustive reduced-transparency combinations were not verified. No real media stream played. This is not full WCAG conformance or independent stage acceptance.

Browser evidence uses Chromium against the production bundle, not the native Tauri WebView. Full exhaustive state coverage and review of all 6,930 inventory records remain open. Stage 02 has not started. Only an independent reviewer may accept Stage 01 or Stage 01B.
