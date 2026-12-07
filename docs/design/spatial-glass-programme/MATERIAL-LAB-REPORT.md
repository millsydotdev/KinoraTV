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
- The live shell sidebar and page header appear. The guided-tour panel now has a production role and fresh browser captures, but there are no Lab fixtures for submenu, dialog, notification, tooltip, player controls, or comparative spotlight scenarios.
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

Still open: licensed photographic test art, evidence that any candidate is visually better, actual refraction, video/media coexistence, dialog/menu/tour/player scenarios, repeatable performance measurements, native WebViews, television-class hardware, and the full renderer scenario matrix. The candidate is a controlled experiment and does not establish performance or acceptance. Rendering research is recorded in [RENDERING-ARCHITECTURE-DECISION.md](RENDERING-ARCHITECTURE-DECISION.md).

## Controlled comparison checkpoint (2026-12-07)

The Lab now pins a Spatial Glass baseline next to a test candidate. Both use the production `popover` role, equal card geometry, the same fictional title and artwork, and the same environment. The candidate adds 12 percentage points of edge strength and 18 points of highlight strength before passing through the production resolver; its extra directional-light cue uses an adjustable angle. It is labelled as a candidate, not an accepted improvement.

Lab-only controls now adjust surface border thickness, corner curvature, directional-light angle, and the artwork palette using the current theme's accent/success/warning/alert tokens. Added environments include a smoked surface and repository-owned `low-orbit.jpg`. Reset restores the complete Lab state. These controls do not change saved appearance preferences or production materials.

Browser inspection verified that the baseline/candidate cards are adjacent and have equal geometry and resting states, that thickness/curvature/angle controls update computed CSS, and that the owned artwork resolves as a local image. Updated rendered evidence is in the [Material Lab gallery](material-lab-evidence/README.md).

Current limits: the artwork is generated fictional catalogue art, not licensed photography; repository search found no video files, so moving-media testing remains unavailable. The moving CSS backdrop is labelled as a pattern. No frame-time or memory benchmark has been captured. The candidate has not been visually accepted, tested in native WebViews or evaluated alongside live video. Shadow softness, genuine refraction, scene overlays, guided-tour/spotlight/player component scenarios, repeatable screenshot controls, and target-device measurements remain open.

## Dev mock art and Phase 01 card scene checkpoint (2026-12-07)

The contaminated Harbour Lights mock artwork has been replaced with clean, generated harbour photography at `src/screens/material-lab-assets/harbour-lights.jpg`. It is used only as labelled sample art inside the development-only Material Lab. The production catalogue entry remains without bundled art. Two more generated room scenes live beside the dev screen source: a warm room is now the default Spatial Glass card environment, and a blue-hour room is an optional comparison. No image contains UI, card chrome, controls, lettering or logos.

The warm room is the recommended environment for Phase 01 Spatial Glass card evaluation because it echoes the approved desktop Welcome room while leaving the actual card, edge and highlight rendered by Kinora. The blue-hour room remains a comparison option. This checkpoint does not add artwork or backgrounds to production onboarding.

The current gallery includes Chromium captures at 1440×900, 1024×768 and 375×812, plus the blue-hour alternative at 1440×900. Image widths loaded at 1672px, and document width matched viewport width at the inspected sizes. Browser console errors: zero. No native WebView or physical TV evaluation was performed.

## Guided-tour material role (2026-12-07)

Phase 01's tour surface now uses the dedicated `tourGuidance` role with a higher legibility floor and floating-surface blur/elevation values. The production tour consumes its resolver tokens; reduced transparency and unsupported-filter fallbacks continue through `.material-surface`. Desktop and mobile tour captures are in the [onboarding evidence gallery](onboarding-phase01-evidence/README.md). No material candidate or fallback was evaluated in a native WebView or with assistive technology.

## Production component fixture follow-up (2026-12-07)

The Material Lab now mounts production `Tabs`, `SwitchControl`, `SliderControl`, `RadioGroup`, `Input`, `Checkbox`, `Tooltip`, `Modal` and `ContextMenu` components beside the existing `Card`, `Button`, `PageHeader` and shell. The Controls tab exposes radio, input and checkbox fixtures; state stays local to the Lab. Chromium inspection verified the dialog opens with `role=dialog` and closes on Escape, and that the context menu exposes its nested submenu. Screenshots are in the [component fixture gallery](material-lab-evidence/README.md).

At 1440×900, 1024×768 and 375×812, document widths matched viewport widths. Full-page captures measured 1440×2628, 1024×2911 and 375×6693. Chromium reported zero errors. Tooltip hover, menu boundary collision, assistive technology and native focus restoration, player/notification/tour fixtures, native WebViews, video compositing and target-device performance remain unverified. This is not a complete overlay or responsive acceptance matrix.

## Resolver controls follow-up (2026-12-07)

The production component sample now exercises actual resolver roles (`popover`, `menu`, `dialog`) and distinguishes Spatial Glass from the solid fallback. Its directional highlight switch and strength slider update the rendered CSS highlight. A shared `DropdownSelect` chooses the role; an accessible tooltip wraps the constraints control. Focused Chromium inspection confirmed role-specific values (`backdrop-filter: saturate(1.3) blur(20px)` and 68% opacity for the default popover), solid fallback (`backdrop-filter: none`, 100% opacity), dialog role selection and highlight values 0/1. The default state and Controls tab were captured at three viewports; the gallery records full-page dimensions and browser error count.

The existing PageHeader notification control also opens the production Notification Center inside the Lab shell; Chromium confirmed the real drawer carries the `notification` role and closes cleanly at 375×812. It does not alter notification data. Player controls, an inline tour panel/spotlight fixture, learning surfaces and additional nested overlays remain absent. Automated scenario capture/export and exhaustive role/tier/accessibility matrices are also missing. Native WebViews and physical display performance remain untested.

## SVG backdrop-filter compatibility checkpoint (2026-12-07)

The W3C Filter Effects Level 2 draft permits SVG filter references in `backdrop-filter`, but WebKit bug 245510 remains open. Its latest status note records dropped reference filters and a GPU-process crash in a trunk test case. The proposed WebKit implementation and WPT test pull requests were both still open on 2026-12-07. Since Tauri uses WKWebView on macOS and WebKitGTK on Linux, an SVG-reference backdrop effect cannot be treated as a shared renderer candidate until the shipped WebKit builds are fixed and directly verified.

Sources: [W3C Filter Effects Level 2](https://www.w3.org/TR/filter-effects-2/), [WebKit bug 245510](https://bugs.webkit.org/show_bug.cgi?id=245510), [WebKit implementation pull request 68614](https://github.com/WebKit/WebKit/pull/68614), [WebKit test pull request 69566](https://github.com/WebKit/WebKit/pull/69566), and [Tauri process model](https://v2.tauri.app/concept/process-model/).

This is a platform compatibility finding, not a Kinora performance measurement. The Material Lab should continue comparing production CSS materials and fallbacks. Chromium-only SVG experiments, if later needed, must remain isolated and must not be used to accept the shared renderer.

## Current fine-texture capture (2026-12-07)

A fresh isolated Chromium run captured the Lab's Fine Texture environment at 1440×900 (DPR 1). The full document measured 1440×2672, all 13 preview images loaded at 1672px natural width, horizontal overflow was absent, and the browser reported zero errors and warnings. The baseline and candidate occupy the same y-position and height; their widths differ by 0.015625 CSS pixels. The screenshot shows a modest candidate edge/highlight change, not evidence of a confirmed visual improvement. See the [current capture and accessibility snapshot](material-lab-evidence/README.md#current-lab-state-fine-texture-2026-12-07).

This is a single Chromium viewport and static environment. It adds no performance, multi-engine, native WebView, reduced-transparency, accessibility technology, video or physical-device evidence. Workgroup 03 remains partial.

## Workgroup 03 handoff complete (2026-12-07)

The dev-only Lab is now complete as a repeatable browser instrument for the next material implementation group. Spatial and Liquid baselines each sit beside a controlled candidate; the nine named material alternatives plus Classic remain visible on the same role, artwork, geometry and environment. The selected artwork color is consistent across comparisons. A new `overlap` environment shows nested surfaces. The Lab's shadow-softness control directly changes the production `popover` depth token, and the other optical controls map to actual resolver values or clearly labelled Lab-only geometry. Refraction remains unavailable and is explicitly not simulated.

The production fixture now includes the live `PosterCard`, actual `PlayerControlHub` with no stream, shell and navigation, real segmented tabs and controls, dropdown popover, context menu and nested submenu, dialog, notification drawer, tooltip, and the real Appearance tour with its live target spotlight. The player sample uses inert content so interaction cannot affect a library item, stream, or saved settings. The Lab tour action does start the real tour and records progress only in the current isolated browser profile.

Scenario export and import round-trip the full Lab state. The import parser rejects unsupported versions, malformed state, invalid environments and foreign `format` markers, while retaining bounded legacy material-config import through `sanitizeMaterial`. Scenarios remain local to the dev route and do not write to appearance preferences.

Current rendered evidence and exact limits are indexed in the [Workgroup 03 gallery](material-lab-evidence/README.md). Chromium rendered 14 cards and all owned artwork at 1440×900, 1024×768 and 375×812 without document overflow. Browser interactions verified scenario download and restoration, real shadow-softness token updates, dialog Escape dismissal, nested submenu visibility, the inert no-stream player fixture and the Appearance tour spotlight. Current console errors: zero.

This closes Workgroup 03's Lab implementation and browser-evidence deliverables for handoff. Workgroup 04 has since implemented role-aware optical values and recorded browser and native performance evidence; acceptance remains open because the native 10,000-channel profile exceeded its WebKit memory budget and timed out. See [Workgroup 04 report](WORKGROUP-04-MATERIAL-IMPLEMENTATION-REPORT.md). This Lab does not claim optical accuracy, native WebView equivalence, assistive-technology conformance, TV hardware behavior, or performance acceptance.
