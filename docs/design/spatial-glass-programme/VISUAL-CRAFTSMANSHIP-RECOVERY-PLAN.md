# Visual Craftsmanship Recovery Plan

Status: coordinated plan for owner review. This plan preserves the existing stage IDs and finding history. It does not authorize broad visual rollout or future packages.

## Scope and current pass

The published 4.7/10 score is the current baseline, not a completion claim. The published findings and source observations remain intact, and the historical original 66 observations remain unavailable and unreconciled. The 14 KUI findings are not a complete inventory of remaining design work. The existing defect register, Package reports and roadmap remain the source of stage ownership.

This pass implements only the authorized information-integrity remediations KUI-AUD-001, KUI-AUD-002 and KUI-AUD-008. It also prepares a production-rendered comparison of three environmental directions and maps the remaining recovery work to Packages 01-08. No default appearance was selected. No broad material, geometry, typography or palette rollout is included.

The onboarding workstream belongs to a separate chat. KUI-AUD-005 and Stage 06B are handed off there. `Setup.tsx` and `Setup.css` were not changed.

## Immediate integrity remediation

| Finding | Change in this pass | Verification | Remaining boundary |
|---|---|---|---|
| KUI-AUD-001 | Keep demo activity out of outbound client-library sync; label Home and Library sample activity as simulated and separate from personal history; mark sample items in context; make sample episode details state source availability clearly. | Store privacy regression test and Home, Library, Series and episode-dialog regression coverage. | Full profile-state audit, provider-reported history, analytics, migration and every non-sample source state remain Package 04 work. |
| KUI-AUD-002 | Shared context menus only offer Watch Now when a real source exists and sample mode is off. Episode cards and episode dialogs require an explicit playable source. Sample Home and Library actions open details rather than a no-stream player. | Card/context-menu and episode-dialog tests, Home flow assertions, plus isolated native playback smoke coverage. | Connecting, failed, resume and source-priority states need full Stage 10-12 acceptance. |
| KUI-AUD-008 | Browser preview reports storage capacity unavailable instead of returning a fixed synthetic volume. Home and Local Media avoid presenting unavailable capacity as a measurement. | Browser storage regression test and rendered Home/Settings evidence. | Native capacity behavior and all storage-provider edge cases remain outside this change. |

Touched production surfaces: `src/state/store.tsx`, `src/lib/native.ts`, `src/components/Tiles.tsx`, `src/components/EpisodeDetailModal.tsx`, `src/screens/Home.tsx`, `src/screens/Library.tsx`, `src/screens/LiveTV.tsx`, `src/screens/LocalMediaTab.tsx`, and `src/screens/SeriesDetail.tsx`. Regression coverage is in adjacent component/screen tests plus `src/state/storePrivacy.test.tsx`.

## Matched production visual comparison

The local gallery contains 26 production captures under `.local/visual-craftsmanship-recovery/`: six routes/states for each direction, three matched movie-detail captures on the supported Light theme, four additional sample-integrity after-states, plus an isolated native active-playback capture. The primary comparison uses 1440 x 900, Slate, teal semantic accent, demo catalogue and unchanged material settings. Only the custom environment tint and secondary accent differ. Each direction includes Home, TV Guide, movie detail, Settings, shared context menu and player controls. The Light-theme supplement compares the same movie-detail content and viewport on a bright canvas. The native playback capture is 1600 x 960 in an isolated XDG profile.

| Direction | Environment tint | Secondary accent | Slate `--bg` / `--surface-1` | Light `--bg` / `--surface-1` |
|---|---|---|---|---|
| A. Neutral smoked mineral glass | `#89939b` | `#c6cbce` | `#0b1319` / `#1a202b` | `#f0f3f5` / `#fbfbfb` |
| B. Cool graphite and silver glass | `#718092` | `#c3cedb` | `#0c121a` / `#191f2b` | `#eff2f5` / `#fafafb` |
| C. Warm mineral glass with restrained amber | `#9a8065` | `#d5bd98` | `#171009` / `#1b1f2c` | `#f4f1ee` / `#fbfaf9` |

Open `gallery.html` in that directory for the same-route comparison. `capture-manifest.json` records route, viewport, profile, variables and screenshot hashes. The gallery is evidence for comparison only. It does not select a default or replace the user's appearance settings. The browser player state is the intentionally honest no-stream sample preview. The separate native capture proves active playback using a deterministic local fixture, but its SMPTE test pattern is not representative high-detail entertainment content and cannot be compared across the three browser environment profiles because demo and imported-source catalogues are mutually exclusive.

## Recovery sequence mapped to the existing programme

| Package and stages | Recovery work and dependencies | State after this pass |
|---|---|---|
| **01: 04A, 04B, 05, 06, 06B, 07** | Use the A/B/C evidence for owner direction before changing defaults. Then inspect resolved values and actual output for every registered material role, including canvas, navigation, floating headers and controls, dense information, cards, menus/submenus, popovers, tooltips, dialogs, drawers, bottom sheets, player/audio controls and system feedback. Recover geometry, padding, alignment, spacing and typography by component family. Review overlay action hierarchy, anchoring, collision, focus restoration and keyboard/touch/remote use. Refine the existing sidebar and Home without erasing useful functions or repeated rail intent. Coordinate Stage 06B with the separate onboarding chat. | Benchmark comparison prepared. The remaining implementation and independent review are open. No palette or material choice was accepted. |
| **02: 08, 09, 10, 11, 12** | Complete the TV Guide redesign and responsive states while retaining duration-proportional programme geometry. Review timeline labels, navigator, channel identity, selection/focus/scheduled broadcast/actual playback, recording and catch-up states. Recover movie/series artwork fallbacks, provenance, metadata and source-dependent actions. Review the active player, moving content, transport, scrubbing, volume, overlays, recovery and continuity on real fixture streams; keep fullscreen and device-dependent states explicitly unverified until exercised. | KUI-AUD-001/002 safeguards landed in relevant shared surfaces. Full visual acceptance, provider/local coverage, guide modes and advanced player verification remain open. |
| **03: 13, 14, 15** | Design music, radio, podcasts, audiobooks, books, news, sports, archives, education and specialist hubs around their actual tasks. Keep shared identity/action primitives, but establish purpose-built information hierarchy and workflows. Validate supported formats, provenance, rights and playback/reader capabilities before surfacing them. | Direction and dependencies are recorded; no future family redesign is implemented here. |
| **04: 16, 16A, 16B, 16C** | Rebuild personal library, history, collections, analytics, local media, sources, provider status and artwork tools with distinct personal, imported, provider-reported and sample provenance. Establish identity/source precedence, rights/provenance, artwork fallback, cache freshness, refresh, failure, matching, manual override and diagnostics. Coordinate provider and library contracts with onboarding. | Sample-history sync leak fixed at the shared store boundary. Broader source, migration, analytics and artwork workflows remain open. |
| **05: 17, 17A, 17B, 18** | Organize Settings by user goal. Build Appearance, Audio/Speaker, Video/Display and Microphone/Voice studios only around detected or native-supported capabilities. Separate advertised, detected, configured and actual output. Validate backend scope before exposing hardware controls; share contracts with onboarding instead of creating parallel setup systems. | Browser storage claims corrected. Hardware discovery and permanent Settings architecture are not implemented. |
| **06: 19, 20, 20A, 20B** | Design external-agent integration, Control Centre, devices, casting, notifications, task feedback, system UI, interface sound and ambient experiences with explicit consent, capability and completion states. Preserve security boundaries and existing feedback pending scoped approval. | Planned only. |
| **07: 21, 22** | Design Android/Remote and Smart TV/TV Box experiences with directional focus, Back behavior, safe areas, distance readability and supported device capabilities. Validate on actual supported hardware; emulation is not physical-device acceptance. | Planned only. |
| **08: 23, 24** | Apply accessibility, large text, touch/remote, reduced motion/transparency, responsive, localization and performance acceptance throughout each package. Finish with independent evidence-backed disposition and retain unresolved items. Proposed 9/10 craft targets remain proposals subject to owner approval. | Focused tests passed. No final independent acceptance, exhaustive responsive review or score claim was made. |

## Shared design review checklist

For each owning stage, inspect actual production composition rather than treating token or CSS migration as design completion:

- Page hierarchy, navigation redundancy, useful density, margins, alignment, whitespace and responsive flow.
- Typography, optical alignment, metadata hierarchy, icon meaning, artwork identity, classification and fallback behavior.
- Relationship among canvas, structural surfaces, dense content, floating controls, highlights, edges and semantic accent.
- Geometry, boundaries, internal padding, focus, selection, hover/pressed/disabled states and contextual action ordering.
- Open, loading, connecting, playing, empty, failed, unavailable, retry, recovery and continuity states.
- Reduced transparency and renderer fallback, reduced motion, keyboard, touch, directional remote, large text and contrast.
- Evidence from matching routes/states and resolved appearance settings, with narrow and television-sized captures in addition to desktop resting views.

Preserve useful functionality and existing profile data. Avoid solving composition problems by adding blur, gradients, shadows, borders or capsules without a demonstrated task benefit. Keep real platform limits visible and do not expose preference-only controls as functioning hardware configuration.

## Onboarding handoff and coordination

The separate onboarding chat owns KUI-AUD-005, Stage 06B, `Setup.tsx` and `Setup.css`, plus first-run and migration composition. This pass does not compete with that work. Coordinate these contracts before integration:

1. Sample/demo activity must remain separate from personal history and remote sync.
2. Profile-scoped storage, provider/source imports, library migration and restoration must have one owner and explicit migration behavior.
3. Appearance choices must use the existing theme/material preferences, preserving Kinora Classic and each user's custom choices.
4. Source, guide, artwork and metadata provenance must remain honest through setup and later Settings.
5. Hardware/device choices may only claim support when the native runtime detects/configures them; share the same capability contract with permanent Settings.
6. Contextual help belongs with the feature stage and must be revisitable without duplicating setup flows.

The onboarding blueprint and its direction artifacts currently appear as user-created working-tree files. Preserve those edits while the separate workstream continues.

## Evidence and blockers

- Published audits, stage reports, KUI IDs and programme defect register remain unchanged. The published 30 source observations and unavailable original 66 remain separate evidence classes; none were closed by this plan.
- Focused browser and component/store regression tests cover the three authorized integrity fixes. Isolated native playback passed 18/18 harness assertions. The harness reports that fullscreen did not enter in this session.
- Active playback was directly captured from a deterministic local fixture. The capture uses a moving-color SMPTE test pattern and is evidence of real playback/control composition only, not of realistic cinematic image quality, bright-scene control contrast or high-detail motion.
- A/B/C captures show the same browser route states and semantic accent. Their existing UI still contains open design findings; a matched gallery is not approval or a claim of premium acceptance.
- Remaining blockers include owner choice of a visual direction, lawful/identified production artwork and metadata provenance, source/provider capability contracts, actual device/hardware access, broad window/input/accessibility coverage, moving high-detail video fixtures, and independent review.
- Future packages are direction and dependency planning only. This document does not authorize their implementation, version changes, releases, merges or publication.
