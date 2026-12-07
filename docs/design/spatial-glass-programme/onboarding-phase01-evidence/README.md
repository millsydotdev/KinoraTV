# Phase 01 production review evidence

**Disposition: owner review pending.** These are production `/setup` route captures from the local Vite app, not prototype renders. The approved references remain authoritative. Browser emulation does not establish native shell, physical TV, remote, touch or assistive technology behavior.

## Capture conditions

- Branch: `v0.6.2`; application version: `0.6.2`.
- Repository head before the current CSS-only visual correction: `fb60476f437a9224a2a641b98ac0d3893746e800`. The capture reflects the current working tree, including the warm room scrim, separate cool TV scrim and Studio viewport scrolling.
- Route: `/setup` at `http://127.0.0.1:5199`, in isolated Playwright context `kinora-phase01-baseline`.
- Welcome state: onboarding v2, in progress, no interests selected. Studio comparison: Easy Setup selected, Live TV and Films & Series selected.
- No provider account, real playlist, guide, personal library or watch history was connected. Browser storage is isolated from Kinora's real data.

## Current renders

| Surface | Viewport | Capture | Reference |
|---|---:|---|---|
| Room Welcome | 1920×1080 | [Current production render](welcome-room-verified-1920x1080.png) | [Approved Welcome reference](../onboarding-phase4-prototype/review-evidence/approved-welcome-reference.webp) and user's supplied room mock |
| TV Welcome | 1920×1080 | [Current production render](welcome-tv-verified-1920x1080.png) | [TV Welcome reference](../onboarding-phase4-prototype/review-evidence/references/television-welcome.webp) and user's supplied astronaut mock |
| Configuration Studio | 1487×1058 | [Current production render](studio-current-1487x1058.png) · [Reference beside production](studio-reference-vs-production.webp) | [Studio reference](../onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp) |
| Configuration Studio | 1440×900 | [Top](studio-current-1440x900.png) · [Footer reached by internal scroll](studio-current-1440x900-footer.png) | [Studio reference](../onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp) |
| Room Welcome | 390×844 | [Full-page mobile render](welcome-room-mobile-390x844.png) | Responsive inspection only |
| TV Welcome | 390×844 | [Full-page mobile render](welcome-tv-mobile-390x844.png) | Responsive inspection only |

## Comparison findings

- The separate layouts are retained: the desktop Welcome uses the warm room and couch composition, while TV Welcome uses the cool astronaut composition and its distinct headline, interest chips and five setup cards.
- At 1920×1080, the TV render is pixel-identical to the user-supplied astronaut screenshot (0 differing pixels). The room render differs in 3,402 pixels out of 2,073,600 (0.164%); the composition, palette, copy and control positions match by visual inspection. Small differences are renderer-level pixels, not a layout change.
- The Studio remains a close implementation rather than an accepted exact match. Production adds a **Save and leave** sidebar action, labels the reference's singular **Media Library** as **Media libraries**, and uses a less luminous selected Easy Setup treatment. The reference and production images are supplied side by side for review.
- At 1440×900 the page stays within the viewport; the Studio's center column scrolls internally to reach its footer. This was checked after the CSS change.
- At 390 px, both Welcome layouts are vertically scrollable. The TV cards reserve space for their right-arrow controls, so descriptions no longer sit beneath the arrows.

## Limits

This pass did not verify tablet, mobile landscape, 320 px, 4K, keyboard-only, gamepad, native remote, physical TV, screen reader, forced colors, large text, reduced motion, native shell or real provider behavior. Studio action destinations and production operation outcomes are not accepted by screenshot comparison. No Phase 01 requirement is closed by these captures.

## Additional onboarding captures (2026-12-06)

These captures were taken from the current local working tree on `v0.6.2` at 1440×900, except Help mobile at 375×812. The isolated `kinora-phase01-today` browser context was used; it contains only synthetic demo/setup data and is separate from the owner's Kinora storage. The tour is shown on Home with demo catalogue artwork and no connected provider.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Easy Setup | 1440×900 | [Music step](setup-music-step-current-1440x900.png) | Music selected; workflow continues into Radio, appearance/accessibility, profiles, devices and review. This is a handoff, not a configured source. |
| Help & Learning | 1440×900 | [Full page](help-centre-current-1440x900.png) | Searchable guide index, route links, version history and tour entry points. |
| Help & Learning | 375×812 | [Full mobile page](help-centre-current-375x812.png) | Reflow checked at 375 px; no horizontal overflow observed. |
| Guided tour | 1440×900 | [Getting started, step 1](guided-tour-current-1440x900.png) | Home is dimmed while Sources is spotlighted; the compact callout sits beside the target. |
| Guided tour | 1440×900 | [Sources, step 2](guided-tour-sources-step-current-1440x900.png) | The real Add Source link is highlighted after clicking Sources. |
| Guided tour | 1440×900 | [Source type, step 3](guided-tour-source-type-current-1440x900.png) | The source type selector is highlighted on the real Add Source page. |
| Guided tour | 375×812 | [Mobile navigation, step 1](guided-tour-mobile-current-375x812.png) | The menu button is highlighted with the updated click instruction; the card stays near the target. |
| Guided tour | 375×812 | [Mobile Add Source, step 2](guided-tour-mobile-source-step-current-375x812.png) | After opening the menu and choosing Sources, Add Source becomes the highlighted target. |
| Setup checklist | 1440×900 | [Complete task list](setup-checklist-current-1440x900.png) | Saved setup status distinguishes done, current, optional, and upcoming tasks; each task can be reopened. |
| Setup checklist | 1440×900 | [Paused Home checklist](setup-checklist-home-current-1440x900.png) | The profile-scoped task list remains available on Home after setup is paused. |
| Setup checklist coach | 1440×900 | [TV guide task](setup-checklist-guide-step-current-1440x900.png) | Choosing a task opens it and places the spotlight card beside the real XMLTV address field. |
| Setup checklist coach | 375×812 | [TV guide task](setup-checklist-guide-step-current-375x812.png) | The page scrolls the target into view and positions the callout above it without horizontal overflow. |

The tours remain non-modal so highlighted production controls can receive clicks. Reduced-motion settings disable the pulse and animated scrolling. Remote, screen-reader and native behavior remain unverified. These captures use isolated synthetic onboarding state and document implementation only; they do not establish owner acceptance or exact mock fidelity.

## Explicit tour interaction policies (2026-12-07)

Each step declares whether it presents information, invites exploration, navigates to another route, or activates the highlighted action. Only the matching target advances a navigation or activation step. Other application controls remain usable while the tour is open, and their actions do not silently advance it.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Getting Started tour | 1440×900 | [Navigate step](guided-tour-interaction-policies-1440x900.png) | Sources is the live target; the action is labelled as navigation and the callout sits beside it. |
| Getting Started tour | 375×812 | [Compact navigate step](guided-tour-interaction-policies-375x812.png) | The mobile menu remains the target and the coachmark stays within the viewport. |

Vitest: 13 guided-tour and Help tests passed. TypeScript passed. Chromium was reloaded after HMR changes; the policy renders showed zero console errors and document width matched 375 px. Native, TV remote, keyboard-only, screen-reader and forced-colour policy behavior still needs direct verification.

## Appearance and accessibility tour (2026-12-07)

The optional Appearance tour moves from the visible Spatial Glass/Classic presets and Spatial environment to the collapsed Fine-tune disclosure, then text scale and motion. It does not change settings automatically. Closed `<details>` descendants are excluded from target selection, so the Getting Started tour also uses the visible presets instead of hidden theme radios. The Fine-tune panel stays closed until the user opens its highlighted summary.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Appearance tour | 1440×900 | [Text scale step](guided-tour-appearance-1440x900.png) | Fine-tune is open and the callout sits beside the real text-scale slider. |
| Appearance tour | 375×812 | [Motion step](guided-tour-appearance-375x812.png) | The real motion selector is highlighted above the compact coachmark; no horizontal overflow. |

Chromium verified all five step targets, opening Fine-tune only when its summary is clicked, 1440×900 and 375×812 bounds, and no horizontal overflow. The browser reported zero errors and warnings. Focused Vitest passed 22 tests; TypeScript passed. `npm run test:gate` and `bash scripts/ci-local.sh` passed; the latter includes dependency and loopback-fixture checks. The release-verifier error output during Vitest is expected negative-fixture coverage. Isolated native UI smoke was skipped because the local debug/fixture environment is offline. Native, keyboard-only, screen-reader, remote/gamepad, zoom, forced-colour, and reduced-motion behavior are not established by these browser captures.

## First-run tour (2026-12-06)

The optional Setup review action starts a resumable tour from Home. The tour explains Home and Search, visits only the profile's selected media areas, then points to Help. Each step highlights a live control, places the callout near it, and advances after a real navigation click. On compact screens, the menu opens first and the selected area link receives the highlight. Test state uses synthetic interests `tv` and `podcasts`; no connected source is implied.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| First-run tour | 1440×900 | [Home](first-run-tour-home-1440x900.png) | Home navigation is highlighted with the nearby step card. |
| First-run tour | 375×812 | [Home](first-run-tour-home-375x812.png) | Compact menu button is highlighted; no horizontal overflow. |
| First-run tour | 375×812 | [Open Live TV](first-run-tour-mobile-nav-375x812.png) | The open drawer exposes the real Live TV link, which receives the highlight. |
| First-run tour | 375×812 | [Explore Live TV](first-run-tour-live-375x812.png) | Clicking the highlighted link changes route and advances to the Live TV heading. |

The focused tour, onboarding-learning and Setup suites pass (27 tests). Playwright confirmed the mobile menu-to-Live TV route transition and no browser console errors. Physical remote, assistive technology and native behavior still require their own verification.

## Spatial guided-tour checkpoint (2026-12-07)

The Getting Started tour now uses the registered Spatial Glass `tourGuidance` material role. Its highlight follows the target's measured corner geometry, breathes gently until the user moves on, and leaves more of the application visible. The guidance panel sits beside the target where space allows and moves above or below it on compact screens. Back and the primary step action form the main row; Pause tour and End tour are secondary actions. ResizeObserver tracks target and panel dimensions, while the target observer watches route content and semantic visibility changes rather than every class mutation. The highlighted production control remains clickable.

Progress now records profile-scoped stable step IDs and distinct in-progress, paused, skipped and completed states. Existing v1 index-only records remain readable and map to the current stable step list. Finishing no longer deletes the completed record; manually starting a completed tour replays it from the beginning.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Getting Started tour | 1440×900 | [Spatial guidance and Sources spotlight](guided-tour-spatial-guidance-1440x900.png) | Persistent soft target pulse and nearby floating guide panel. |
| Getting Started tour | 375×812 | [Compact navigation spotlight](guided-tour-spatial-guidance-375x812.png) | Menu target and coachmark remain visible without horizontal overflow; panel is below its target, not fixed to the viewport bottom. |
| Getting Started tour | 1440×900 | [Add Source spotlight](guided-tour-spatial-guidance-add-source-1440x900.png) | The second step follows the real Sources link and highlights Add Source; navigation does not submit the source form. |

Focused tour, learning and material tests pass (24 tests); TypeScript passes. Playwright measured a 375 px document width on the 375 px viewport, captured both screenshots, and reported no browser errors. This verifies Chromium only. Target placement still overlays content when no unoccupied region exists; other tour routes, mobile keyboard behavior, native WebViews, television/remote and assistive technology remain unverified.

### Action-target refinement (2026-12-06)

Selected media steps now spotlight a useful live control instead of the page heading: channel and catalogue search, the podcast feed field, Radio's custom-stream control, or the Books local-open action. No source is submitted and no book is selected automatically. The captured state uses only synthetic interests `tv` and `podcasts` in an isolated browser context.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| First-run tour | 1440×900 | [Home action step](first-run-tour-action-home-1440x900.png) | Real Home navigation target with a nearby coachmark. |
| First-run tour | 1440×900 | [Podcast action step](first-run-tour-podcast-action-1440x900.png) | Podcast feed field receives the spotlight; the coachmark explains that entry is optional. |
| First-run tour | 375×812 | [Podcast action step](first-run-tour-podcast-action-375x812.png) | Callout remains below the highlighted field and within the viewport; no horizontal overflow. |

The focused tour suites pass (11 tests), TypeScript and repo guard pass, the browser error console is empty, and the mobile document width matches its 375 px viewport. Other selected-interest routes were checked through target-map tests but were not individually browser-rendered. Keyboard-only, screen-reader, remote, native-window and zoom behavior remain unverified.

## Interactive coachmark refinement (2026-12-06)

The step callout now points directly to its target, including when a mobile-width callout spans most of the viewport. The highlighted target pulses twice, then settles. Route-changing actions remain clickable; the primary alternate is labelled "Skip this step". This keeps the tour under user control without implying that the action was completed.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Getting Started tour | 1440×900 | [Sources navigation step](guided-tour-option-2-spotlight-1440x900.png) | Compact coachmark beside the highlighted Sources link, with the real Home page dimmed behind it. |
| Getting Started tour | 375×812 | [Mobile menu step](guided-tour-option-2-spotlight-375x812.png) | Coachmark pointer aligns to the menu button; target remains clickable. |

Focused `GuidedTourHost` tests passed (5 tests), and TypeScript passed. Browser inspection found no console errors or warnings. The mobile pointer position was checked against the menu button's rendered bounds. Full keyboard-only, screen-reader, remote, native-window and all-tour-route behavior remain unverified.

## Current-source Workgroup 01 tour capture (2026-12-07)

The current published source was opened at `http://127.0.0.1:5199` in an isolated Playwright context. Setup was deferred only in that context, then the existing Getting Started tour was started. No personal source, profile data, credential, or real service was used.

| Surface | Viewport | Capture | Inspection |
|---|---:|---|---|
| Getting Started tour, Open Sources | 1440×900 | [Current production-preview render](wg01-current-tour-1440x900.png) | Callout anchored at the highlighted navigation area. Current broad dim and accent ring are visible. |
| Getting Started tour, Open Sources | 375×812 | [Current production-preview render](wg01-current-tour-375x812.png) | Callout is within the viewport; target measures 44×44 CSS pixels. No horizontal overflow was visible. |

The browser reported zero console errors and warnings. At 375×812 the callout measured 351×338px with a 16px radius, 0.76 background alpha and `saturate(1.26) blur(22px)`; the scrim computed to 40% black and the target ring used the accent color with an approximately 3px animated stroke. The accessibility snapshot exposed a labelled tour region, progressbar, heading and polite live description. These are browser observations only; they do not prove native composition, keyboard-only completion, screen-reader behavior, remote operation or reduced-transparency fallback.

SHA-256: desktop `d7c917f53b8097a3eb82e1bc89b932c47a74f9f5246b847320b3dfcf95dea9b1`; mobile `5dea83df91ef04929f9b193ec8f37c7131d3d4756b1376c08eb0cbf419a68888`.

## Current first-run responsive check (2026-12-07)

A fresh isolated Chromium context opened `/setup` at the current published source commit `f15f1c3317cfaa0df5a05c19bbcc5812a24f54c3`, application version 0.6.2. The 780x966 viewport has no horizontal overflow and the browser reported zero console errors and warnings. No real profile, source, credential, or service was used.

| Surface | Viewport | Capture | Result |
|---|---:|---|---|
| Room Welcome, first-run state | 780x966 | [Production-preview screenshot](wg01-current-first-run-780x966-2026-12-07.png) · [Accessibility snapshot](wg01-current-first-run-780x966-2026-12-07.yml) | Sample Preview overlaps the Music & Radio interest card by 105.3x38 CSS pixels, covering its label area. |

This is a directly measured responsive defect, recorded as `KUI-AUD-016`. The check covers this one browser state and viewport only. Pointer/touch and keyboard action separation, alternate widths, TV Welcome, native rendering, and assistive technology remain unverified. SHA-256: screenshot `788c5510c01d7d2120193e0dd07afe90f570633088605b2770ea5932f2dd01f2`; accessibility snapshot `b6a114fbbd9039ae44a9d60ef8227423c6fd1b90836ec11e575d75a007c6ef1f`.

The preceding undated capture files (`wg01-current-first-run-780x966.png` and `.yml`) are retained as generated. Its PNG is byte-identical to the dated screenshot; the dated snapshot is the hash-recorded canonical accessibility capture.

## Podcasts source step (2026-12-06)

The selected Podcasts setup step now opens the production Podcasts screen through a named onboarding route and offers a direct return to the exact paused step. Successful RSS/Atom subscription or at least one successfully persisted OPML feed completes the step; opening the page alone does not. Existing profile subscriptions count as configured. Browser preview cannot access external feeds, so the screen states that limit and uses no direct browser network request.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Easy Setup | 1440×900 | [Podcasts step](setup-podcasts-handoff-1440x900.png) | The checkpoint and optional skip are visible before opening the existing source screen. |
| Easy Setup | 375×812 | [Podcasts step](setup-podcasts-handoff-375x812.png) | The checklist, source handoff and return controls reflow with no horizontal overflow. |
| Podcasts | 1440×900 | [Onboarding destination](setup-podcasts-destination-1440x900.png) | Return link and browser-preview native requirement are visible above RSS/Atom and OPML controls. |
| Podcasts | 375×812 | [Onboarding destination](setup-podcasts-destination-375x812.png) | The return link, explanation, form and OPML action fit the mobile viewport width. |

The focused source/workflow suites pass (43 tests). Native fetch, native file selection, and real feed authorization were not exercised; the fetch client uses a mocked Rust bridge in tests.

## Books source step (2026-12-06)

The selected Books workflow now opens the real Books screen with a return link. Opening a local file completes the setup step only after its profile bookshelf record persists. A custom OPDS catalogue completes the step after the guarded native fetch succeeds and its verification timestamp persists. Browser preview explains that OPDS fetching requires the desktop native service, and the OPDS client no longer uses browser `fetch`.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Easy Setup | 1440×900 | [Books step](setup-books-handoff-1440x900.png) | The selected Books step links to the existing reader and catalogue flow. |
| Easy Setup | 375×812 | [Books step](setup-books-handoff-375x812.png) | Handoff and return controls fit the narrow layout. |
| Easy Setup, light theme | 1024×768 | [Books step](setup-books-handoff-1024x768-light.png) | Compact layout and light theme checked without horizontal overflow. |
| Books | 1440×900 | [Onboarding destination](setup-books-destination-1440x900.png) | Return link and browser-preview network limitation are visible. |
| Books | 375×812 | [Onboarding destination](setup-books-destination-375x812.png) | The Books screen fits the mobile viewport width. |

The Bookshelf, reading progress and onboarding completion remain profile-scoped. Existing unscoped cached files migrate only when exactly one profile bookshelf owns the matching book id. OPDS catalogue configuration and its validation timestamp remain device-wide, but the shared timestamp does not count as another profile's setup completion. Authenticated OPDS feeds are explicitly unsupported. Tests use a mocked native bridge; native OPDS requests, real file persistence/quota failure, ambiguous legacy cache recovery, screen reader, remote and native GUI behavior remain unverified.

## Music catalogue step (2026-12-06)

The Music step now opens the existing Music Discovery & Archives screen and provides a direct return to the paused setup checkpoint. The explanation says that the user can save a catalogue or archive to profile-scoped My Sources, then manually confirm. It explicitly does not claim that saving proves connectivity or playback. The current screen is a discovery catalogue, not a verified personal music library or streaming integration.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Easy Setup | 1440×900 | [Music handoff](setup-music-step-current-1440x900.png) | Music step explains profile-scoped catalogue references and offers the existing discovery screen. |
| Easy Setup | 375×812 | [Mobile Music handoff](setup-music-step-375x812.png) | Checklist, explanation, destination and manual completion controls reflow vertically. |
| Music | 1440×900 | [Onboarding destination](setup-music-destination-1440x900.png) | Existing discovery catalogue with a return link to setup. |
| Music | 375×812 | [Mobile destination](setup-music-destination-375x812.png) | Return link and catalogue filters remain within the 375 px viewport. |

The focused workflow and media-screen tests cover navigation, return, and manual confirmation. Browser preview found a cross-origin Musopen logo request blocked by the remote server; this is catalogue artwork, not a Kinora app exception. No live source connection, native import, music playback, provider account, profile-switch race, screen reader, remote, or native-shell behavior was verified.

## Radio station step (2026-12-06)

The selected Radio step opens the existing Radio station directory at `/radio?onboarding=radio` and shows a direct return to the paused setup checkpoint. The existing screen supports station discovery and a custom stream URL. A listing or playback attempt does not complete setup; the user returns and confirms manually. No source check, URL persistence, or successful audio playback is inferred by onboarding.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Easy Setup | 1440×900 | [Radio handoff](setup-radio-step-1440x900.png) | Music is marked complete; Radio is the active step, with manual confirmation and its station-directory route. |
| Easy Setup | 375×812 | [Mobile Radio handoff](setup-radio-step-375x812.png) | Checklist and workflow controls fit the narrow layout. |
| Radio | 1440×900 | [Onboarding destination](setup-radio-destination-1440x900.png) | Existing directory and a return link above the station catalogue. |
| Radio | 375×812 | [Mobile destination](setup-radio-destination-375x812.png) | Return link and hero controls fit within 375 px; category filters scroll horizontally. |

The isolated browser flow opened Radio and returned to the same setup step. At 375 px, document width matched the viewport; no browser console errors were reported. This pass did not exercise a real stream or the native guarded proxy. Custom radio playback remains available in session memory, but its URL is excluded from persisted recent-station history; legacy custom-radio history entries are filtered on load. Security follow-up remains for podcast queue entries: the existing audio queue serializes `AudioTrackState.streamUrl` to profile-scoped localStorage, so signed or credential-bearing enclosure URLs are not protected by the Trakt metadata vault policy.

## Films and series source step (2026-12-06)

The selected Films and series step now opens the Local Media tab through `/library?tab=local&onboarding=films`. Saving a local folder in Kinora's native service marks the step complete for the same profile and paused setup checkpoint; a failed save does not. The existing media-server screen remains an explicit alternate path; browser Back returns to setup for manual confirmation. Browser preview states that local folder setup requires the desktop app. The local folder header now wraps its action on narrow screens.

| Surface | Viewport | Capture | State shown |
|---|---:|---|---|
| Easy Setup | 1440×900 | [Films and series step](setup-films-handoff-1440x900.png) | Local folder and media-server paths are distinct; opening a path alone does not complete the step. |
| Local Media | 1440×900 | [Onboarding destination](setup-films-destination-1440x900.png) | Return link, native requirement, and empty local-folder state. |
| Local Media | 1024×768 | [Compact light-theme destination](setup-films-destination-1024x768.png) | Light theme checked; document width remains 1024 px. |
| Local Media | 375×812 | [Mobile destination](setup-films-destination-375x812.png) | Folder action wraps below its heading; document width remains 375 px. |

Two component tests cover persisted-save completion and failed-save handling; workflow tests cover the destination route. The browser error console was empty and no horizontal document overflow was observed at 375 or 1024 px. Native folder selection, path validation and real scan outcomes were not exercised in this browser session; screen reader, remote, and physical device behavior remain unverified.
