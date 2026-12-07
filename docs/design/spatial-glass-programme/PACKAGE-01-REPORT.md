# Package 01 visual foundation and application experience

Reviewed base: `122d471c0ea13ff46136ecb97c3d4d684f1724c6`. Version: 0.6.2.

## Production changes

- Spatial Glass resolves an illuminated, neutral warm canvas with translucent sidebar and header controls. Mineral Smoke is the recommended default. Graphite Silver and Deep Petrol are selectable in Appearance. The accent and material settings remain independent. Classic uses the solid material preset.
- The shell reserves a separate toolbar for page actions, gives mobile search its own space, and places remote hints in content flow. Opening a collapsed sidebar group reveals its destinations. Notifications use a smaller floating panel.
- Home features Low Orbit, puts sample disclosure below the actions, removes the enclosing action capsule, and aligns the rails with the hero. Card actions appear on hover or focus with fine pointers and stay visible for TV and coarse pointers. The contaminated Harbour Lights image is disconnected from the catalogue.
- Discovery uses keyboard navigable filters, a responsive genre grid and an explicit no-results state. Settings wraps longer section names and uses the appearance and material resolvers for previews.
- Source restoration shows genuine startup status. Route loading uses layout-specific skeletons. First run offers appearance and viewing mode and retains the current setup step if interrupted.
- Shared context menus position to measured bounds and handle keyboard selection, dismissal and focus return. Collection actions support pointer and keyboard submenus. Long press on poster, wide, episode, channel and streaming cards opens the menu without activating the card when the press is released. Remote Back resolves the visible active overlay. Shared modal and tab identifiers are instance-specific. Rating Undo restores the prior rating.

## Verification

The transfer archive contains 59 production screenshots across 32 route paths, matched before and after samples, a recording of the initial flow and media action, and manifest entries with environment, route and hashes. The baseline was built from the reviewed commit. Browser samples use Chromium and fictional demo data with external requests blocked. Native samples use the repository's generated loopback HLS fixtures in an isolated Tauri profile.

Native source setup passed 15/15 checks and playback passed 18/18 checks on the repeated smoke run. Captures show native video time advancing with controls visible and the guide overlay mounted. The smoke runner's fullscreen probe returned false in Xvfb, so fullscreen entry is unverified. The playback images show moving test patterns, not a representative cinematic scene or verification over a dedicated set of film shots.

The browser run covered Recordings action bounds and hit targets at 320, 375, 667, 768, 900, 1100 and 1440 CSS pixels, setup resume, context-menu navigation and dismissal, pointer and keyboard collection submenus, the menu-to-collection dialog transition, and a 375x812 long-press release check. Device and route evidence is representative and subject to independent review.

## Findings and remaining work

The 17 reviewer observations are traced in the defect register without adding them to the count of 30 existing open findings. The original 66 stable findings require the original audit files. The 22 source-reported observations retain their classification. The 34 material roles remain registered and only observed consumers receive updated evidence references.

The full state matrix and complete overlay migration remain open, including every specialist overlay, exhaustive nested-overlay combinations, screen-reader and physical-device verification. Representative nested-menu and long-press paths now pass. The Guide timeline and playback-specific design belong to Package 02. Full provider and artwork lifecycle work belongs to Package 04. Settings hardware and display calibration belong to Package 05. Hardware-specific TV composition belongs to Package 07. Owner palette and independent visual acceptance remain pending.

## Guided-tour presentation checkpoint (2026-12-07)

On `v0.6.2`, the tour coachmark uses the new `tourGuidance` material role, target-derived corner geometry, a lighter contextual scrim and a persistent restrained pulse. The panel adapts to the target and viewport, and separates primary step navigation from Pause and End tour. Target and panel size observation plus a reduced semantic mutation filter keep placement current without reacting to every class change. Tour progress now stores stable profile-scoped step IDs and completed status; old index-only progress remains readable.

Focused Vitest and TypeScript checks pass. Playwright captured 1440×900 and 375×812. At 375px the document width is 375px; the guide is positioned next to the mobile menu target. A real Sources click opened the Sources route, and the second click opened the existing Add Source page without submitting it. Computed Chromium style confirmed the `tourGuidance` role, 22px effective backdrop blur and 0.4 spotlight scrim. The remaining limitations are native rendering, remote/gamepad, assistive technology, larger text, forced colors, tour coverage and crowded-target placement. These changes do not accept Package 01 or Phase 01.

## Explicit guided-tour interaction policies (2026-12-07)

Each tour step now declares `information`, `explore`, `navigate` or `activate`. Navigation steps advance only after their declared target changes to the expected route. Activation steps finish only after the intended control is activated. Explore steps leave advancement to the user, and information steps never infer completion from unrelated clicks. The tour remains non-modal and does not disable background controls; only target actions drive tour progression.

Verification: 13 focused tour/Help tests and TypeScript passed. The refreshed 1440×900 and 375×812 Chromium captures were visually inspected after reload. No fresh console errors or mobile horizontal overflow were observed. This follow-up remains local; keyboard-only and assistive-technology confirmation, native/remote input, forced colors, other tour variants and Phase 01 acceptance are open.

## Appearance tour target correction (2026-12-07)

The existing Getting Started tour now targets the visible Spatial Glass/Classic presets instead of theme radios inside the collapsed Fine-tune disclosure. A separate Appearance and accessibility tour guides the user through the presets, environment, Fine-tune disclosure, text scale, and motion. It leaves settings unchanged unless the user interacts with a highlighted control. The shared tour host excludes hidden descendants of closed `<details>` from spotlight target resolution and rechecks when their `open` state changes.

The five-step sequence was browser-checked at 1440×900 and 375×812. The Fine-tune section opens only after the user activates its summary; the text-scale and motion targets then become visible and are highlighted in turn. Current renders are indexed in the [evidence gallery](onboarding-phase01-evidence/README.md). The full quality gate and `ci-local.sh` pass on this tree. Isolated native UI smoke remains skipped because its local debug/fixture environment is offline. Phase 01 is still partial; native and assistive-technology behavior are unverified.
