# Kinora Frontend Programme Roadmap

This is the agreed implementation sequence. Responsive composition, accessibility, visual verification, and performance apply to every stage. Stage completion means implementation evidence is ready for independent review; only the independent reviewer may accept a stage.

| Stage | Scope | Exit evidence | Status |
|---|---|---|---|
| 00 | Baseline and exhaustive UI inventory | Route, surface, state, responsive, accessibility, source-risk, and evidence ledgers with direct evidence distinguished from representative coverage | Engineering baseline conditionally accepted; exhaustive visual audit remains open |
| 01 | Semantic colour architecture | Central resolution model, migrated consumers, preference migration, contrast tests, color inventory, and production evidence | Engineering foundation conditionally accepted; broad visual review remains open |
| 02 | Spatial Glass material engine | Configurable materials, environmental response, layered material roles, fallbacks, and compositing evidence | Engineering foundation conditionally accepted through Stage 02B; role verification remains open |
| 03 | Geometry, typography and motion | Shared geometry, type scale, motion rules, focus and reduced-motion evidence | Not accepted; Stage 03B/03C evidence is recorded, independent review pending |
| 03B | Visual design recovery | Correct the complete appearance defaults, Settings benchmark, shell material presentation, finding IDs and ledgers before later design stages | Implementation recorded; no independent acceptance claimed |
| 03C | Product design and frontend audit | Capture current routes, verify selected material/rating states, update findings and record evidence limits | Audit evidence recorded; no independent acceptance claimed |
| 04 | Shared component library | Reusable components with documented variants, states, keyboard behavior, and responsive evidence | Await Stage 03C independent review; not started |
| 05 | Menus and overlay architecture | Context menus, nested menus, dialogs, sheets, portals, focus restoration, and collision evidence | Planned |
| 06 | Application shell and sidebar | Responsive shell, navigation organization, headers, collapsed states, and persistent chrome | Planned |
| 07 | Home and discovery | Home, search, genres, discovery flows, loading and empty states | Planned |
| 08 | TV Guide and channels | Guide density, channel browsing, schedule states, remote and gamepad focus | Planned |
| 09 | Catch-up and DVR | Catch-up, recording, reminders, schedule and failure states | Planned |
| 10 | Movies and series | Catalogue, details, episodes, artwork and collection flows | Planned |
| 11 | Video player | Playback states, controls, recovery, subtitles, audio tracks, docks and overlays | Planned |
| 12 | Broadcast Hub and Control Centre | Broadcast navigation, categories, levels, technical controls and focus behavior | Planned |
| 13 | Audio experiences | Music, radio, podcasts, audiobooks, queue, persistent player and expanded player | Planned |
| 14 | Reading experiences | Books, reader, PDF, OPDS, typography, navigation and responsive states | Planned |
| 15 | Specialist content hubs | News, sports, documentaries, education, culture, gaming, language, archives and other specialist destinations | Planned |
| 16 | Library, sources and artwork | Personal library, collections, history, source management, discovery and artwork workflows | Planned |
| 17 | Settings and Appearance Studio | Settings organization and a full appearance editor, built on Stage 01 color foundations | Planned |
| 18 | Microphone and voice | Voice permissions, activation, feedback, cancellation and unavailable-device states | Planned |
| 19 | Assistant and agent UI | Assistant surfaces, actions, confirmations, capabilities and explicit consent | Planned |
| 20 | Devices and system UI | Casting, connections, notifications, tasks, diagnostics, native dialogs and device states | Planned |
| 21 | Android companion | Companion app composition, navigation, pairing, responsive behavior and device evidence | Planned |
| 22 | Responsive and input refinement | Desktop, tablet, mobile, television, keyboard, touch, remote and gamepad refinements | Planned |
| 23 | Accessibility and performance | Integrated accessibility, assistive input, contrast, motion, transparency and performance remediation | Planned |
| 24 | Final independent acceptance | Evidence-backed review of resolved findings, limitations, release readiness and acceptance decision | Planned |

## Carry-forward requirements

- Preserve Stage 00 findings, historical limitations, screenshot provenance, and the unresolved independent reviewer's original 66 findings until their source evidence is available. Do not invent their contents.
- Record actual routes, conditional surfaces, overlays, portals, native-facing interfaces and relevant application states. A source census is not a runtime mount graph.
- Keep direct captures, representative evidence, and unverified cases distinct. Do not claim a complete audit from representative samples.
- Keep the established Kinora design direction and approved mockup as the visual source of truth. Later stages may improve composition only within their scope.
- Preserve profile isolation, Rust/native boundaries, playback continuity, application versioning, and repository release controls.
- Do not treat this roadmap as authorization to redesign a future stage early. Shared fixes may prepare foundations, but each stage's product work remains scoped to its row.
