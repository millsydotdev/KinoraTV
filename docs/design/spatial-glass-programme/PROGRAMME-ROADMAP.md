# Kinora Frontend Programme Roadmap

This is the implementation sequence. Responsive composition, accessibility, meaningful action feedback, asset truth, visual verification and performance apply in every stage. Implementation evidence is prepared for independent review; only the independent reviewer may accept a stage. Package 01 is authorised by the owner. Remaining packages require their own authorisation.

| Stage | Scope | Exit evidence | Status |
|---|---|---|---|
| 00 | Baseline and exhaustive UI inventory | Route, state, responsive, accessibility, source-risk and evidence ledgers with direct evidence distinguished from representative coverage | Engineering baseline conditionally accepted; exhaustive visual audit remains open |
| 01 | Semantic colour architecture | Resolver, migrated consumers, preference migration, contrast tests, colour inventory and production evidence | Engineering foundation conditionally accepted; broad visual review remains open |
| 02 | Spatial Glass material engine | Configurable materials, environmental response, layered roles, fallbacks and compositing evidence | Engineering foundation conditionally accepted through 02B. Initial development-only Material Lab and rendering decision are recorded in `MATERIAL-LAB-REPORT.md` and `RENDERING-ARCHITECTURE-DECISION.md`; role, performance, native and visual acceptance remain open |
| 03 | Geometry, typography and motion | Shared geometry, type scale, motion rules, focus and reduced-motion evidence | Not accepted; 03B/03C evidence is recorded, independent review pending |
| 03B | Visual design recovery | Correct complete appearance defaults, Settings benchmark, shell material presentation and findings | Implementation recorded; no independent acceptance claimed |
| 03C | Product design audit and closeout | Review valid route evidence, reconcile accessible findings, preserve blocked evidence and update the programme | Bounded closeout recorded; original 66 remain blocked because the source register is unavailable |
| 04A | Premium Liquid Glass visual benchmark | Comparable production route evidence for Home, shell, appearance controls, contextual controls, guide and player; state and responsive captures; verified source and runtime limits | Implemented as a bounded benchmark on v0.6.2; owner palette and independent visual acceptance pending. Active moving video unavailable, so player compositing remains unverified |
| 04B | Shared component redesign and production rollout | Approved benchmark translated across shared controls, documented variants/states, interaction and responsive evidence, regression comparison | Package 01 implementation evidence recorded. Remaining coverage and independent review are open. |
| 05 | Complete overlay architecture | Context menus and nested submenus, dropdowns, popovers, tooltips, rich information tips, dialogs, drawers, bottom sheets, command palette, notifications, tasks, player overlays, optional voice-command and external-agent access surfaces, and device selector; anchoring, collision, stacking, keyboard/remote input, dismissal and focus restoration evidence | Package 01 implementation evidence recorded. Remaining coverage and independent review are open. |
| 06 | Application shell, navigation and header | Preserve/refine floating sidebar; review back/forward, search, mode, optional microphone, external-agent status, notifications, casting, device controls, Control Centre, profile and clock as independently grouped controls over the app canvas; avoid an enclosing header rectangle and crowding | Package 01 implementation evidence recorded. Remaining coverage and independent review are open. |
| 06B | Onboarding and contextual learning ([master blueprint](ONBOARDING-MASTER-BLUEPRINT.md), [Phase 2 architecture](ONBOARDING-PHASE-2-ARCHITECTURE.md), [direction gallery](ONBOARDING-DIRECTION-GALLERY.md), [Phase 3 high-fidelity gallery](ONBOARDING-PHASE-3-GALLERY.md), [Phase 4 prototype](onboarding-phase4-prototype/README.md), [Phase 01 ledger](ONBOARDING-PHASE-01-LEDGER.md), [production evidence](onboarding-phase01-evidence/README.md)) | First run, lifecycle and migration, genuine source setup, appearance/accessibility, profiles, backup/restore, optional device setup, tours, feature discovery, contextual help, progress, skip/resume and accurate Home handover | Phase 01 production implementation is in progress on `v0.6.2`. Groups 01A–01Q remain open according to the ledger. Owner visual acceptance and independent review are pending. Original 66 findings remain blocked and unreconstructed. |
| 07 | Home and discovery | Home hierarchy, search, genres and discovery states; truthful catalogue assets, matching, refresh, failure and manual override flows; recommendation and empty-state evidence | Package 01 implementation evidence recorded. Remaining coverage and independent review are open. |
| 08 | TV Guide and channels | Adaptive remaining-viewport guide layout accounting for headers, toolbars, safe areas, persistent players and remote hints; redesign date/time, now marker, timeline, channel identity, programme states, zoom, filters, bouquets, tools, details, browsing, empty/error, recordings and catch-up; retain duration mapping and virtualisation | Package 02 implementation recorded; broad route, input-mode and independent visual review remain open |
| 09 | Catch-up and DVR | Catch-up, recording, reminders, schedule and failure states with truthful operation feedback | Package 02 implementation recorded; native scheduling, conflict and storage verification remain open |
| 10 | Movies and series | Catalogue, details, episodes, artwork, rating authority and collection flows; remove contaminated demo artwork only with approved replacement assets; verify title/art matching and technical metadata provenance | Package 02 implementation recorded; provider, local-media and metadata coverage remains open |
| 11 | Cinematic player | Video identity, playback controls, transport dock, timeline, scrub previews, volume, now/next, compact broadcast banner, fullscreen, transitions, recovery and playback continuity | Package 02 implementation recorded; real playback, fullscreen and native recovery evidence remain open |
| 12 | Broadcast Hub and Player Control Hub | Mini Guide grid/list, programme information, channel drawers, calibration, equaliser, subtitles, diagnostics, recovery, expansion/collapse and focus/continuity; each advanced control gets a purposeful interface, not a generic settings list | Package 02 implementation recorded; transition, live-stream and device-capability evidence remains open |
| 13 | Audio experiences | Music, radio, podcasts, audiobooks, queue, persistent and expanded players; resource identity and artwork provenance | Planned |
| 14 | Reading experiences | Books, reader, PDF, OPDS, typography, navigation, licensing cues and responsive states | Planned |
| 15 | Specialist content hubs | News, sports, documentaries, education, culture, gaming, language, archives and other specialist destinations; asset and metadata truth | Planned |
| 16 | Library, sources and artwork | Personal library, collections, history, source management/discovery, artwork workflows, source priority, cache/refresh/failure and manual overrides | Planned; current artwork-management header clipping is an open finding |
| 16A | Provider integration, media identity, metadata and artwork resolution | Provider capabilities, stable cross-source identity, source precedence, metadata provenance, role-aware artwork and fallback | Planned |
| 16B | Cache lifecycle, image processing, freshness, prefetching and performance | Dimension/suitability checks, bounded processing, freshness, access-based eviction, pruning, deduplication, registry persistence, viewport-aware prefetch and subscription cost | Planned |
| 16C | Library, Sources, Artwork Manager and diagnostics | Integrated personal media, source workflows, artwork tools, diagnostics, recovery and operation feedback | Planned |
| 17 | Settings and Appearance Studio | Settings organization and full appearance editor built on Stage 01; preserve Spatial Glass first/default and Kinora Classic second; exact Spatial Glass palette and environmental styling require owner visual approval | Planned |
| 17A | Appearance Studio and general Settings organisation | Search coverage, discoverable groups, profile-safe appearance controls and useful previews | Planned |
| 17B | Audio, Speaker, Video and Display studios | Actual output/input capabilities, supported speaker/AVR layouts and DSP, calibration, diagnostics, display selection/capability, picture preview, scaling, HDR, decode/frame rate, subtitle preview; distinguish advertised, detected and actual output | Planned; verify backend/platform capability before exposing controls |
| 18 | Microphone and Voice Studio | Device selection, supported gain, input test/level, explicit permission, language, supported noise/echo processing, push-to-talk, spoken responses, cancel/disconnect recovery and global HUD states: listening, interpreting, executing, success, failure | Planned; no capture without explicit action |
| 19 | External Agent Access and Integration Management | Explicit server activation, secure connection setup, endpoint and trusted-agent identity, connection testing, scoped permissions, read-only access, playback-control permissions, command history, actual execution outcomes, revocation, disconnection and diagnostics; no embedded chatbot, mandatory model or silent server activation | Planned; no fabricated integrations |
| 20 | Control Centre, devices and system UI | Global Control Centre, casting, device management, notifications, background tasks, diagnostics, native dialogs and connection feedback | Planned; keep security and consent boundaries |
| 20A | Control Centre, devices, casting, notifications, downloads and task management | Actual capabilities, consent, retrieval/progress/error/retry feedback and shared system controls | Planned |
| 20B | Interface sound design, branded startup identity, ambient experiences and system feedback | Accessible, preference-aware sound/haptic direction and real feedback behavior; preserve existing sounds until scoped approval | Planned |
| 21 | Android application and Kinora Remote | Both applications, pairing, directional/Back behavior, channel entry, transport, volume, touch, safe areas, orientation and viewing-distance readability; test on actual supported hardware | Planned; physical device evidence distinct from emulation |
| 22 | Smart TV and TV Box Mode | Complete TV experience with directional focus, Back behavior, channel entry, transport, volume, safe areas and viewing-distance readability; test supported hardware | Planned; physical device evidence distinct from browser emulation |
| 23 | Accessibility and performance | Integrated assistive input, contrast, motion/transparency, large text, target size, mounted surface review and hardware performance remediation | Planned; these checks also apply in every earlier stage |
| 24 | Final independent acceptance | Evidence-backed disposition of resolved findings, limitations, release readiness and independent acceptance decision | Planned |

## Delivery packages

The stage IDs above remain the engineering and findings references.

| Package | Scope | Stage references |
|---|---|---|
| 01 | Visual foundation, shared controls and overlays, shell, startup, onboarding, Home and Discovery | 04A, 04B, 05, 06, 06B, 07 |
| 02 | Television and cinema, including full guide, catch-up, DVR, movie and series interfaces, cinematic player and Broadcast Hub | 08, 09, 10, 11, 12 |
| 03 | Audio, reading, specialist hubs and supported expanded media families | 13, 14, 15 |
| 04 | Providers, identity, metadata, artwork, caches, library and Sources | 16, 16A, 16B, 16C |
| 05 | Settings, Appearance Studio and supported audio, speaker, video, display and microphone hardware studios | 17, 17A, 17B, 18 |
| 06 | External Agent Connectivity, devices, Control Centre, connected services, optional voice interaction, interface sound, feedback and ambient experiences | 19, 20, 20A, 20B |
| 07 | Android, Kinora Remote, Smart TV, TV Box Mode, Fire TV and supported device input | 21, 22 |
| 08 | Final production refinement, accessibility, localisation, performance, security and acceptance | 23, 24 |

See [Package 01 evidence and findings](PACKAGE-01-REPORT.md) for the current implementation and outstanding verification.

## Expanded Phase 01 completion workgroups

The owner-authorized Phase 01 completion programme uses Workgroups 01-16 as an execution sequence. They do not renumber, replace, or close the existing roadmap stages, packages, historical design stages, or Phase 01 requirements 01A-01Q. The mapping below places the expanded workgroups inside the existing roadmap:

| Workgroup | Scope | Existing roadmap mapping |
|---|---|---|
| 01 | Full repository investigation, source inventory, defect reconciliation, accessibility register, baseline evidence | Stage 00; all existing source, state, defect, integration, media, platform, and verification registers |
| 02 | Spatial Glass rendering research and architecture decision | Stages 02, 02B, and 04A; `RENDERING-ARCHITECTURE-DECISION.md` |
| 03 | Production-component Material Lab and reproducible comparisons | Stages 02, 04A, and 04B |
| 04 | Optical material engine, rendering tiers, environment and measured performance | Stages 02, 02B, 04A, and 23 |
| 05 | Shared material ownership and control/overlay consolidation | Stages 04B and 05 |
| 06 | Typography, geometry, spacing, iconography, motion, and development design tools | Stages 01, 03, and 03B |
| 07 | Appearance workspace, live previews, preference migration | Stages 01, 17, 17A, and 17B |
| 08 | Shared shell, navigation, overlays, feedback, and common experience | Stages 05, 06, 07, and 20 |
| 09 | Onboarding refinement on the accepted shared foundations | Stages 06B and 07; retain requirements 01A-01Q |
| 10 | Guided-tour architecture, focus, placement, presentation, and persistence | Stages 05, 06B, 07, and 23 |
| 11 | What's New, returning users, Help & Learning, contextual guidance | Stages 06B, 07, 17A, and 23 |
| 12 | Shared component/material adoption across production consumers | Stages 04B-20, respecting the page-specific boundaries of Packages 02-08 |
| 13 | Complete frontend jobs, future features, media and integration inventories | Stages 13-24 and existing capability/media/platform matrices; inventory now, implementation in its authorized phase |
| 14 | Responsive, accessibility, native and physical-device verification | Every applicable stage; especially Stages 21-24 |
| 15 | Visual inspection, regression quality gates, independent acceptance evidence | Every implementation batch; especially Stages 23-24 |
| 16 | Checkpoints, backups, publication, roadmap and final handover | Every workgroup and the final Stage 24 evidence package |

Workgroup order is governed by the owner-provided Phase 01 completion programme. Investigation, register updates, and verification continue throughout. Workgroup 01 remains in progress; its current reconciliation and source route map are recorded in `WORKGROUP-01-RECONCILIATION.md` and `SOURCE-ROUTE-MOUNT-MAP.json`. Workgroup 02's rendering research and CSS-first architecture decision are complete for implementation handoff in `RENDERING-ARCHITECTURE-DECISION.md`. Workgroup 03's dev-only Material Lab and browser evidence are complete for handoff. Workgroup 04 has implemented role-aware optical values and browser evidence, but is blocked from acceptance by the failing native large-catalogue performance profile; see `WORKGROUP-04-MATERIAL-IMPLEMENTATION-REPORT.md`. Do not start Workgroup 05 until Workgroup 04 is closed. Cross-platform and physical-device acceptance remains with Workgroup 14.

### Workgroup dependency and concurrency boundary

Keep Workgroups 01–16 in the order above when accepting their shared dependencies. A later workgroup’s isolated audit, regression, or source-only investigation does not certify an earlier foundation and does not start that workgroup’s general rollout.

- **Rendering chain:** record Workgroups 02–04 decisions, fixtures, performance and material gates before treating a common optical role as accepted. Preserve the explicit Workgroup 05 dependency on Workgroup 04; component experiments and narrow correctness fixes do not waive it.
- **Onboarding and tours:** retain existing functional Setup and Help flows. Major common visual changes in Workgroups 09–10 that consume appearance/material foundations must wait for the relevant shared contract and matching appearance/accessibility evidence. Previously authorised narrow recovery, bug fixes and observation are not visual acceptance or permission for a redesign.
- **Parallel evidence:** Workgroups 01 and 13–15 can gather independent inventories, accessibility evidence and regression receipts against pinned revisions. Keep follow-ups isolated, one shared runtime/acceptance owner per actual gate, and route dependent changes back through their owner rather than accepting separate slices as a completed programme.
- **Closeout:** Workgroup 16 preserves revision, ownership, scope and remaining limits. Ordered dependency acceptance, a candidate checkpoint, and a protected publication decision are different actions; nothing here approves publication.

## Comprehensive frontend refinement, in progress

The owner authorised a repository-wide implementation pass on `v0.6.2` on 2026-12-05. The branch and application version remain unchanged. Work is being mapped to the existing stages and the existing `DEFECT-REGISTER.json`; this pass does not supersede Packages 01-08 or claim independent acceptance.

The first implementation batch fixes nested media-card actions, primary-target directional navigation, filter semantics, unsourced official rating marks and fabricated local-media ratings, rating-display preference coverage, stale discovery-status wording, sparse singleton-feature composition, compact detail-header overlap and native fullscreen control state. The category, card, rail and detail changes have targeted regression coverage and isolated rendered captures. Full route/component coverage, broad stylesheet consolidation, complete responsive review, physical input verification and native fullscreen smoke remain open.

### Shared design contract for the onboarding workstream

Setup remains owned by Chat 2 and was not changed. Shared UI should continue to use the existing theme tokens, geometry and spacing preferences, typography roles, `PageHeader`, shared buttons and fields, material roles, visible focus styles and reduced-motion behavior. Page shells own available space; compact layouts must account for wrapped headers in document flow. Do not add a separate palette, geometry system, preference store or component layer for onboarding. The implementation evidence gallery is local at `.local/frontend-refinement/index.html` and is not an approval of a palette or onboarding direction.

## Required feedback in every stage

For each meaningful action, specify applicable pending, loading, connecting, processing, genuine progress, success, failure, warning, retry, cancellation, undo, offline, unavailable capability, permission and recovery feedback. Use inline status, contextual HUD, toast, notification history or task interface according to operation. Never invent progress or report success before completion; avoid unnecessary notifications.

## Programme-wide acceptance contract

Every future stage assesses applicable visual composition, alignment, spacing, typography, iconography, geometry, material/color relationships, loading and empty states, feedback/recovery, tooltips, onboarding, motion, interface sound, accessibility, mouse/keyboard/touch/gesture/remote/gamepad, responsive behavior, artwork/metadata, data/playback continuity, localization, performance and platform capability. Maintain route/component/interaction-state coverage; resting screenshots alone are not interaction acceptance.

## Expanded media-family investigation (Stages 13-16)

Assess supported versus proposed music videos, playlists, trailers, extras, podcasts, audiobooks, documents, magazines, comics, photos, personal video, slideshows, sports events, education and karaoke. For each proposed family record source compatibility, file formats, playback/reader support, identity, metadata, artwork, navigation, controls, permissions and devices. Do not create empty destinations. Preserve distinction between existing and proposed capability.

## Carry-forward requirements

- Preserve all pre-existing unresolved findings, including the inaccessible original independent 66, colour declarations, material integration, geometry, typography, iconography, accessibility, playback continuity, performance, security and native verification. Do not fabricate original observations or close findings on architecture alone.
- Keep direct, representative and unverified evidence distinct. Trace every screen, route family, mounted control, conditional surface, overlay and relevant state to its source and evidence.
- Preserve the approved mockup where it remains authoritative, the profile/security boundaries, Rust/native boundaries, playback continuity, current application version and release controls.
- Treat source indexes and catalogues as content requiring provenance. Verify artwork identity/rights, regional rating authority and technical badge source; distinguish advertised, detected and device-output formats.
- Stage completion prepares evidence for independent review. This roadmap does not authorise implementation of future stages. Package 02 requires separate owner authorisation.
