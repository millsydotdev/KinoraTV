# Material Lab: initial implementation checkpoint

Date: 2026-12-06

Branch: `v0.6.2`

Starting commit: `538dbb3acc1d068479cf7ae76d81e30e1e4fdbc0`

Published checkpoint: `46c2addb12e4fdc1a5d89081c7b86edda578fbec` (`feat: add development material lab`). The local branch and a fresh fetch of `origin/v0.6.2` both resolve to this commit; the worktree is clean after publication.

Status: development instrument implemented; material and Phase 01 visual acceptance remain open.

## Implementation

- `/dev/material-lab` exists only in development builds and uses the normal application shell.
- It runs the production `resolveMaterial`, role constraints, surface opacity limits, accessibility and runtime support checks.
- Eleven existing presets use the same floating `popover` role, geometry, text, buttons and background test at once. The nested title caption uses the production `mediaCard` role.
- Ten CSS-owned environments cover graphite, mineral, warm and cool cinema light, light, OLED, detail, fine texture, highlights and dark gradients. The moving environment is an explicitly labelled CSS pattern, not video.
- Controls adjust opacity, blur, saturation, tint, edge, highlight, reflection cue, shadow, elevation, depth, ambient light and rendering tier. Requested and effective values, role, backend and resolver constraints are visible.
- Reset, JSON export and JSON import are local to the screen. Imported data passes through the existing `sanitizeMaterial` bounds and registered-surface validation; nothing is saved to the user's appearance preferences.
- The screen uses production `PageHeader`, `Sidebar`, `Card`, `Button`, `Input` and `Checkbox` implementations. Nested material cards and captions are both rendered.

## Current evidence

Fresh, isolated Chromium renders use the labelled demonstration catalogue, with no external media loaded:

| Viewport | Document width | Page height | Presets | Browser errors |
|---|---:|---:|---:|---:|
| 1440×900 | 1440 px | 1996 px | 11 | 0 |
| 1024×768 | 1024 px | 2263 px | 11 | 0 |
| 375×812 | 375 px | 5100 px | 11 | 0 |

The viewport images are [desktop](material-lab-1440x900.png), [compact](material-lab-1024x768.png) and [mobile](material-lab-375x812.png). Computed styles showed different resolved opacity and blur values across the floating role for the Spatial, Liquid, Frosted, Crystal, Smoked and Satin candidates. Screenshot evidence validates a Chromium render and document dimensions only.

## Material Lab requirements still open

- No licensed photographic test art is included. The existing demo artwork is fictional product catalogue art; this initial lab uses owned CSS patterns to avoid rights and source ambiguity.
- The comparison currently displays the existing presets. There are no separate improved optical candidates or a candidate-vs-baseline acceptance matrix yet.
- Optical thickness, edge curvature, directional light, separate contact shadow, refraction strength and independently adjustable surface layering do not yet have genuine controls.
- The live shell sidebar and page header appear, but there are no test fixtures for submenu, dialog, popover, notification, tooltip, player controls, guided-tour panel or spotlight.
- There is no reproducible route/state script or in-page screenshot command. Captures are external browser automation artifacts.
- No native WebView, moving video, real photographic or 4K performance test was performed. Do not treat the synthetic motion pattern as video or the CSS highlight as refraction.

## Verification

- `npm run typecheck`: passed.
- `npx vitest run src/screens/MaterialLab.test.tsx`: passed (1 test; confirms all 11 presets, production component copy and local-only preference behavior).
- `npm run test:gate`: passed; 1,615 frontend tests, 23 timezone tests each in London, New York and Auckland, 304 Rust tests plus one ignored, and 3 updater-verifier tests. Repository guard, Markdown, version/changelog, TypeScript, Rust format and Clippy checks passed.
- `npm run build`: passed. A scan confirmed Material Lab code is absent from production assets. Vite still reports the existing large application chunk warning; this dev-only screen is not part of that chunk.
- `npm audit`: 0 vulnerabilities.
- Isolated Chromium: 1440×900, 1024×768 and 375×812; all 11 candidates rendered, document width matched viewport, zero `pageerror` events.
- No user preference was edited or persisted. No native app, physical TV or media stream was started.

The isolated native smoke stage was skipped because its fixture environment was offline. No tests bypassed or excluded.

This is a first usable engineering tool, not a complete Material Lab or Phase 01 acceptance.

## Preview-layer checkpoint (2026-12-07)

The existing production-resolver comparison now exposes six independent, Lab-only preview switches: surface fill, backdrop sampling, edge definition, highlight, reflection cue, and contact shadow. The switches change only the sample cards; they do not modify production styles or saved user preferences. Chromium interactions confirmed that turning backdrop sampling off sets computed `backdrop-filter` to `none` and turning highlight off zeroes the effective highlight while leaving reflection enabled.

Updated screenshots and the evidence limits are recorded in the [Material Lab gallery](material-lab-evidence/README.md). At 1440px, 1024px and 375px, 11 presets rendered, document width matched the viewport, and the browser reported zero errors.

Still open: true photographic comparison art, separate edge-curvature and optical-thickness candidates, actual refraction, video/media coexistence, dialog/menu/tour/player scenarios, repeatable performance measurements, native WebViews, television-class hardware, and the full renderer scenario matrix. The Lab still compares production presets; it does not validate a new material preset or establish performance. Rendering research is recorded in [RENDERING-ARCHITECTURE-DECISION.md](RENDERING-ARCHITECTURE-DECISION.md).
