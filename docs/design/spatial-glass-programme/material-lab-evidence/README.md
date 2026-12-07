# Material Lab evidence

These current-run images were captured from the development-only `/dev/material-lab` route with an isolated Chromium profile, labelled Kinora demonstration content, and no external media source.

## Workgroup 03 completion evidence (2026-12-07)

The development Lab now compares the existing Spatial Glass and Liquid Glass baselines beside controlled candidates using the same artwork, dimensions, role and environment. The registered Frosted, Crystal, Smoked, Satin, Matte, Minimal, OLED, High Contrast and Performance presets remain in the same grid; Classic is a separate solid baseline. The artwork tone switch uses the current theme accent or semantic theme tokens, so comparisons retain a stable selected tone.

Lab-only controls now include real shadow softness (mapped to the production popover depth token), thickness, curvature and directional-light angle, plus independent fill, backdrop, edge, highlight, reflection and shadow layers. The overlap environment renders nested production `Card` surfaces. The component panel mounts `PosterCard` and the real `PlayerControlHub` with no stream and inert interaction, so its controls cannot change user playback or library data. The existing shell supplies the real Sidebar, PageHeader, navigation, notification drawer and tooltips; the Lab includes real design-system buttons, icon buttons, inputs, switches, sliders, segmented tabs, dropdowns, menus, nested submenu, dialog and tooltip. Its tour button launches the real Appearance guided tour with its live spotlight target.

Scenario JSON now round-trips the full local Lab state; imported values are validated before any state update. The baseline/candidate and scenario identifiers are visible in the rendered DOM for reproducible captures. A real browser download followed by file re-import restored the scenario. The [overlap scenario file](wg03-overlap-scenario.json) reproduces the nested-surface view. No Lab state was written to appearance preferences.

| Capture | Viewport | Full document | Verified |
|---|---:|---:|---|
| [Desktop Lab](wg03-material-lab-desktop-1440x900.png) | 1440×900 | 1440×2798 | 14 comparison cards, artwork loaded, no horizontal overflow |
| [Compact overlap environment](wg03-material-lab-compact-overlap.png) | 1024×768 | 1024×3326 | Nested surfaces shown, no horizontal overflow |
| [Mobile Lab](wg03-material-lab-mobile-375x812.png) | 375×812 | 375×7124 | 14 cards, artwork loaded, no horizontal overflow |
| [Production media and player](wg03-production-media-controls.png) | 1440×1000 | 1440×3548 | PosterCard and real PlayerControlHub rendered, no stream |
| [Appearance tour and spotlight](wg03-appearance-tour.png) | 1440×1000 | viewport capture | Appearance tour opened the live target; step 1 of 5 |

The [production media and player accessibility snapshot](wg03-production-media-controls.yml) names the no-stream state and visible component controls.

Chromium interaction also verified scenario export and re-import, shadow-softness changes to the effective resolver depth token, dialog dismissal on Escape, nested submenu visibility, and the sample player fixture. Current-console errors were zero. The screen uses owned fictional artwork and test gradients; this evidence evaluates Chromium rendering and does not establish that the candidate is visually accepted or that it improves physical optical fidelity.

The Lab implementation and browser evidence are complete for Workgroup 03 handoff. Native WebViews, TV devices, physical displays, assistive-technology interaction and repeatable performance benchmarks belong to the later verification workgroup; no performance or multi-engine claim is made here.

Capture and scenario checksums: [WG03-SHA256SUMS.txt](WG03-SHA256SUMS.txt).

The generic [earlier desktop capture](wg03-material-lab-desktop.png) and [earlier mobile capture](wg03-material-lab-mobile.png) are retained from before the shadow-softness control was added. Use the dimensioned final captures above for current review.

## Independent preview layer comparison (2026-12-07)

The Lab has independent preview switches for surface fill, backdrop sampling, edge definition, highlight, reflection cue, and contact shadow. These switches affect only the comparative cards. Chromium interaction confirmed that disabling backdrop sampling resolves the card's computed `backdrop-filter` to `none`; disabling highlight sets its effective value to zero while reflection remains enabled. All 11 preset cards rendered with the default layers enabled.

- [Independent layers, desktop 1440×900](material-lab-independent-layers-1440x900.png)
- [Independent layers, compact 1024×768](material-lab-independent-layers-1024x768.png)
- [Independent layers, mobile 375×812](material-lab-independent-layers-375x812.png)

All three renders showed 11 preset cards; at 1440px, 1024px and 375px the document width matched the viewport. Browser errors: zero. This verifies the Chromium UI and one live layer toggle only. It does not test every toggle combination, native WebViews, assistive technology, video, or performance.

## Phase 01 Spatial Glass card environment and dev artwork (2026-12-07)

The Material Lab remains development-only. Its fictional Harbour Lights preview image at `src/screens/material-lab-assets/harbour-lights.jpg` is clean, generated artwork and is not registered as production catalogue content. The image has no baked-in text, controls, frames or interface shapes. The production movie entry remains without bundled art.

- [Recommended warm-room card environment, desktop 1440×900](material-lab-phase01-card-1440x900.png)
- [Recommended warm-room card environment, compact 1024×768](material-lab-phase01-card-1024x768.png)
- [Recommended warm-room card environment, mobile 375×812](material-lab-phase01-card-375x812.png)
- [Blue-hour room comparison, desktop 1440×900](material-lab-blue-hour-alternative-1440x900.png)

The warm room scene is the recommended visual environment for the Phase 01 Spatial Glass card evaluation. The actual card materials remain generated by Kinora's CSS resolver. The blue-hour scene offers a second lighting comparison. These room assets live with the dev screen source and do not change production onboarding.

All three viewport sizes showed 13 preview cards, matching document and viewport widths, and zero browser errors. The Harbour Lights preview image loaded at 1672px wide. The captures do not claim native rendering, physical TV, accessibility-tool or performance results.

## Production component fixtures (2026-12-07)

The development-only Material Lab now mounts live production tabs, switches, sliders, radio groups, inputs, checkboxes, tooltip, dialog and context menu with a nested submenu. Browser inspection verified the Controls tab, sample dialog open/Escape dismissal, nested submenu visibility, zero console errors and no horizontal overflow at 1440, 1024 and 375px. Player, tour and notification fixtures are not included.

- [Production components, desktop 1440×900](material-lab-components-1440x900.png)
- [Production components, compact 1024×768](material-lab-components-1024x768.png)
- [Production components, mobile 375×812](material-lab-components-375x812.png)

The full-page captures measure 1440×2628, 1024×2911 and 375×6693. The tooltip hover, collision handling, native focus restoration, assistive technology, WebViews and physical-device performance remain unverified.

## Current Lab state, fine texture (2026-12-07)

A fresh full-page capture records the current Lab in its Fine Texture environment. The page measured 1440×2672 at a 1440×900, DPR 1 viewport; all 13 sample images loaded at 1672px source width, the document had no horizontal overflow, and Chromium reported zero console errors or warnings.

- [Current Fine Texture environment, desktop 1440×900](wg03-current-material-lab-fine-texture-1440x900.png)
- [Matching accessibility snapshot and element bounds](wg03-current-material-lab-fine-texture-1440x900.yml)
- [Current Warm Glass Room environment, desktop 1440×900](wg03-current-material-lab-1440x900.png)
- [Matching Warm Glass Room accessibility snapshot](wg03-current-material-lab-1440x900.yml)

The baseline and candidate share y-position, height, border and radius; their measured widths differ by 0.015625 CSS pixels. The screenshot shows the candidate's green edge and directional highlight, but does not establish a meaningful visual improvement. This is one browser, viewport, environment and static frame, not a renderer acceptance or performance result.

### Resolver role and optical control follow-up

The component sample now binds its selected popover/menu/dialog role to the real resolver tokens. The renderer control switches between Spatial Glass and a solid fallback; highlight switch and strength slider change the rendered sample. A dropdown selects the role, and the constraints icon toggles the resolver constraints display. Browser checks observed the role-specific filter/opacity, solid fallback values, dialog role selection, and highlight values at 0 and 1.

- [Component matrix, desktop 1440×900](material-lab-component-matrix-1440x900.png)
- [Component matrix, compact 1024×768](material-lab-component-matrix-1024x768.png)
- [Component matrix, mobile 375×812](material-lab-component-matrix-375x812.png)
- [Highlight switch and strength slider, desktop component sample](material-lab-control-effects-1440x900.png)
- [Production Notification Center, mobile 375×812](material-lab-notification-drawer-375x812.png)

The matrix files are viewport captures at 1440×900, 1024×768 and 375×812; the focused component sample is 391×653. The existing PageHeader notification control opens the production Notification Center, which resolves the `notification` material role; the drawer was closed without mutating its records. Chromium reported zero console errors and a 375px document at a 375px viewport. These checks do not cover native WebViews, video, assistive technology, TV input, or performance.

- [1440×900 desktop](material-lab-1440x900.png)
- [1024×768 compact](material-lab-1024x768.png)
- [375×812 mobile](material-lab-375x812.png)

All three renders showed 11 preset cards, document width equal to viewport width and zero browser page errors. This does not establish native WebView behavior, performance, video compositing, assistive technology behavior or visual acceptance.

## Production content-role consumer (2026-12-06)

The Home empty Live TV setup banner now uses the shared design-system `Card` with the `content` material role. These screenshots were captured from `/` after choosing **Set up later**, in a fresh isolated browser context with synthetic demo catalogue content and no provider connections.

- [Home banner, 1440×900](home-setup-banner-1440x900.png)
- [Home banner, 375×812](home-setup-banner-375x812.png)

The rendered banner exposes `data-material-surface="content"`; computed fill, border, shadow and 16px radius come from the shared theme/material system, while the existing accent stripe and 28px × 36px content padding remain. At 375px the document width equals the viewport width. Browser console errors: zero. These Chromium captures do not verify native WebView appearance or assistive technology behavior.
