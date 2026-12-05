# Phase 4 prototype design QA

> **Owner disposition (2026-12-05): NOT APPROVED.** The PASS statement below records earlier interaction and browser checks only. It does not mean the visual direction was accepted. The current owner direction supersedes the Phase 4 composition; retain this report as historical QA evidence while the isolated prototype is revised. Do not integrate it into production.

**Disposition:** PASS for isolated interaction and browser-responsive review. Production acceptance is not claimed.

## Scope and design choices

Reviewed all 19 Phase 3 desktop compositions through the optimized gallery previews and retained the editable SVGs and original PNGs. The prototype keeps the cinematic welcome, uses the shared Spatial Glass semantic tokens and components, and turns the selected-interest sequence into conditional source branches. It removes repeated source titles, reduces explanatory card density, keeps service maturity visible, and does not add a new global color or component system.

The prototype reuses Kinora Button, Checkbox, Input, Badge, Modal, and SwitchControl. Choice cards are multi-select controls with `aria-pressed`; status badges use the shared Badge. All page-specific layout rules are confined to the prototype stylesheet.

## Journey checks

| Journey | Result |
|---|---|
| Beginner Live TV | Passed by keyboard: select Live TV, enter a reserved example playlist address, preview local fixture response, add to review, finish. |
| Local films and series | Passed: selected local and external-drive fixture locations; media-server branch rejected a non-example host. |
| Media server and household | Passed: fixture connection disclosure, simulated failure, reconnect, success, and disconnect; the separate sample household path exposes Kids Mode without saving a PIN. |
| Podcast listener and book reader | Passed: family chooser opens Podcast feed/OPML and Books/OPDS fixture branches. |
| Home cinema enthusiast | Present as a sample path; audio output remains explicitly unreported, with requested and observed state distinguished. |
| Advanced user | Passed: direct section navigation, return to workspace, switch to Guided Setup, and preserved Easy Setup choices. |
| Accessibility-focused user | Passed: high contrast, large text, reduced motion/transparency controls are prototype-only. Escape returns to the prior section. |
| Restore and sample exploration | Passed: read-only backup preview can be cancelled; Apply remains disabled. Sample details create no playback or history. |
| Save, leave, and resume | Passed: draft remains in the current tab and resumes to the last Easy or Advanced section. |
| TV and remote simulation | Passed in browser: larger controls and heading type, focus-visible styles, and arrow-key directional focus. Native remotes were not connected. |

The full Live TV journey was completed without pointer input. Keyboard checks covered Tab order, Space selection, Enter activation, Escape return, review editing, optional skip, restore cancellation, Save and leave, resume, and completion. The shared Modal supplies focus trapping and restores focus on close.

## Responsive browser review

Reviewed representative live compositions at:

- 320 × 640 and 375 × 812 compact mobile.
- 390 × 844 mobile.
- 834 × 1194 tablet portrait and 1194 × 834 tablet landscape.
- 1280 × 720 and 1440 × 900 desktop.
- 1920 × 1080 television and 3840 × 2160 4K television.

At 320 px, the header wraps to a compact second row, choices and forms become one column, and the sticky action area wraps without losing Back, Skip, or Continue. Tablet uses two columns where space allows. At 4K, TV mode widens its content and increases reading-distance type and focus targets. These checks used a browser viewport override; they do not establish native window, Android, Smart TV, or physical remote support.

## Findings fixed during evaluation

- Removed the duplicate title in the source summary banner.
- Made mobile topbar controls wrap at narrow widths.
- Reset stale success/failure feedback on route and mode changes; pending fixture timers are cancelled on navigation.
- Added an optional guide address alongside the Live TV playlist address.
- Added retry, cancel, and add-to-review actions for fixture connection states.
- Kept duplicate fixture imports idempotent and showed an existing-fixture notice when navigating back.
- Corrected the review copy so a prototype fixture is not described as an empty source setup.
- Focus the new screen heading and return scroll to the top after route changes; fixed the nested main landmark on Welcome.
- Replaced the prototype's duplicate status chip with the shared Kinora Badge.
- Reduced the welcome artwork from 1.8 MB PNG to a 94 KB WebP. The gallery's 19 embedded desktop previews are 477 KB total; all full-resolution PNG and SVG originals remain intact.
- Changed the 4K TV content cap from 1800 px to 3200 px to use large screens more effectively.

## Automated checks

- `npm test`: 7 passed, 0 failed after the prototype build. Includes path branching, reserved-host validation, fixture deduplication, and Sites worker behavior.
- `npm run build`: passed and emitted `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.
- `npm run test:sites`: 4 passed, 0 failed.
- JavaScript bundle after static icon imports: 807 KB minified, 195 KB gzip. Vite retains its >500 KB warning; no separate vendor chunk was added for this local review prototype.

## Shared design-system coordination

The prototype uses the latest shared controls and semantic tokens without modifying shared components. No blocking shared component change was required. The setup-specific multi-select tile remains local because it combines a family icon, explanatory label, and selected state; it does not replace the shared Button or Checkbox. No production onboarding, route, native command, provider integration, or config service was changed.

## Remaining limits and decisions

No real provider, playlist, guide, OPDS catalogue, media server, device, display, audio output, microphone, file system, or backup was contacted. Browser checks did not verify physical hardware, native permissions, Tauri behavior, screen readers, localization, or production scanner behavior. Service maturity labels remain a prototype summary and require a current implementation audit before production use. Owner review is required before production onboarding is implemented.
