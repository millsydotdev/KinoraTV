# Kinora v0.6.2 unified programme baseline

**Assessment date:** 2026-12-05  
**Branch:** `v0.6.2`  
**Purpose:** Reconcile the application and onboarding workstreams, record current evidence and open work, and establish one shared planning baseline.  
**Authority:** Investigation and programme planning only. No palette, broad redesign, version, release, merge or onboarding implementation is approved here.

## 1. Current status

Kinora has a substantial React and Tauri implementation and two documented implementation packages. The shared colour, material, geometry, shell, guide and information-truth work has implementation evidence, but visual acceptance, broad route/state coverage, and device-level verification remain incomplete. Documentation, mockups and passing tests do not close those gaps.

Current conclusions:

- The checkout is on `v0.6.2` at `514094b0e7efd3b8fb87ee3e5dd95380216b439f`, exactly aligned with `origin/v0.6.2` (0 ahead, 0 behind). `package.json` remains 0.6.2.
- Main is deliberately not part of this work. Local `main` is 2 commits ahead and 94 behind `origin/main`; do not merge it into this branch as a reconciliation shortcut.
- The working tree contains prior application changes and artifacts listed below. They were preserved, not staged or committed.
- The current `npm run test:gate` succeeds. Its negative release-fixture messages are expected assertions, not suite failures. Native smoke was skipped; native fullscreen, realistic moving-media presentation and hardware behavior are still unverified.
- The existing A/B/C gallery demonstrates three materially different canvas temperatures, but A and B are close in the captured Home composition and the screenshot set does not select a default. Palette approval remains with the owner.
- The onboarding workstream provides an architecture and three welcome concepts, not an approved expanded gallery or production onboarding redesign. The refined Adaptive Hybrid remains a recommendation pending owner review.
- The stable design and evidence source is the existing programme: [design standard](DESIGN-STANDARD.md), [roadmap](PROGRAMME-ROADMAP.md), [UI inventory](UI-INVENTORY.json), [state checklist](UI-STATE-CHECKLIST.json), [defect register](DEFECT-REGISTER.json), route audit and stage/package reports. This document resolves their present status; it does not replace their detailed evidence.

## 2. Repository and worktree reconciliation

### Git state

`c07bd29` adds the onboarding master blueprint and updates the roadmap/index. `514094b` adds the Phase 2 architecture and three welcome-direction images and updates the roadmap/index. Both commits are ancestors of the current branch and are already on `origin/v0.6.2`. Their presence records the proposal, not owner approval of the selected direction.

The current unstaged worktree has these pre-existing application changes:

| Area | Files | Current interpretation |
|---|---|---|
| Sample activity, playable actions and playback truth | `src/components/EpisodeDetailModal.tsx`, `src/components/EpisodeDetailModal.test.tsx`, `src/components/Tiles.tsx`, `src/components/Tiles.test.tsx`, `src/lib/native.ts`, `src/lib/native.test.ts`, `src/screens/Home.tsx`, `src/screens/HomeAcceptanceFunctional.test.tsx`, `src/screens/Library.tsx`, `src/screens/LiveTV.tsx`, `src/screens/LocalMediaTab.tsx`, `src/screens/SeriesDetail.tsx`, `src/state/store.tsx`, `src/state/storePrivacy.test.tsx` | Uncommitted KUI-AUD-001/002/008 remediation. `git diff` shows sample progress separated from personal history, actions gated on playable sources, scheduled versus actually playing labels, and browser storage reported unavailable. The new privacy test is untracked. Preserve this work and its test. The audit register remains open/partial until the acceptance evidence in the remediation report is completed. |
| Design-programme reports | `docs/design/spatial-glass-programme/INFO-INTEGRITY-REMEDIATION.md`, `docs/design/spatial-glass-programme/VISUAL-CRAFTSMANSHIP-RECOVERY-PLAN.md` | Untracked prior work. Keep as evidence; neither report alone closes its findings. |
| Onboarding concept | `docs/design/spatial-glass-programme/onboarding-phase3/assets/welcome-environment.png` | Untracked prior artifact. Do not overwrite or treat as approved production art. |

There is no staged diff. At audit start and completion these were the only source changes and untracked items observed. No personal source/profile archive or real application data was opened or modified by this audit. The audit does not certify changes made before it began.

### Branches and prior package records

| Ref | State | Disposition |
|---|---|---|
| `v0.6.2` / `origin/v0.6.2` | Equal at `514094b` | Working baseline; retain. |
| local `main` / `origin/main` | Local `main`: 2 ahead, 94 behind | Separate history; no merge or release action. |
| `v0.7.0` / `origin/v0.7.0` | Exists at `5d64867` | Post-v0.6.2 work. Not part of this baseline and not backported. |
| `codex/audit-10-10`, `codex/getrandom-v0.6.2`, older release/security branches | Local refs exist; some upstream refs are absent | Historical only; no branch cleanup performed. |

The committed programme evidence includes Stages 00 through 04A and Package 01/02 reports. Package 01/02 reports are bounded implementation records with stated limitations, not acceptance. At the historical audit baseline, the roadmap described Packages 03–08 without complete specifications or implementation reports. The retention update in Section 7 records newer scoped work without rewriting that audit.

### Reported pre-push issue versus current checks

`ONBOARDING-PHASE-2-ARCHITECTURE.md` says the earlier environment had a pre-push TypeScript failure in the other workstream's unstaged UI files. That statement is a dated coordination note, not a failure reproduced on this checkout. On this tree, `npm run test:gate` passed, including the repository guard, Markdown lint, version/changelog checks, TypeScript, frontend tests, multi-time-zone tests, Rust format/clippy/tests and updater-signature tests. No hook was bypassed.

The red `[RELEASE VERIFY FAILED]` lines during Vitest are emitted by `src/lib/release-pipeline.test.ts` negative fixtures. Those test cases deliberately tamper with checksums, add colliding archives, remove a required installer, corrupt a signature, use a path-escaping URL and alter an Android digest, then assert rejection. The frontend suite finished **197 files / 1,510 tests passed**. The successful positive release fixture also runs. These logs explain the apparent mismatch; they are not evidence of an actual broken release artifact. The hook itself runs guard, Markdown, version/changelog, typecheck, Vitest and Rust checks, not a real release build or native smoke.

## 3. Frontend inventory and coverage

The canonical machine inventory currently contains **41 declared route entries**, **35 screen TSX files**, **96 component TSX files**, **90 stylesheets**, **137 interface records**, **203 captured-state records** and a **779-item requested-surface checklist**. Of the checklist, 50 are direct captures, 570 have representative evidence and 159 are not captured. These counts describe the inventory's evidence model, not that every route or state was accepted. Use [UI-INVENTORY.json](UI-INVENTORY.json) and [UI-STATE-CHECKLIST.json](UI-STATE-CHECKLIST.json) for per-interface/source/evidence traceability.

Route declarations in `src/App.tsx` at this baseline:

| Family | Declared paths | Main implementation |
|---|---|---|
| Home and discovery | `/`, `/discover`, `/genres`, `/genres/:genreId`, `/genres/:genreId/:subgenreId` | `Home`, `DiscoverScreen`, `GenreBrowseScreen` |
| Broadcast | `/live`, `/guide` (redirect to `/live`), `/recordings` | `LiveTV`, `Recordings` |
| Movies and series | `/movies`, `/movies/:id`, `/series`, `/series/:id`, `/series/:id/episode/:epId`, `/tv-shows`, `/tv-shows/:id`, `/tv-shows/:id/episode/:epId` | `Movies`, `MovieDetail`, `SeriesBrowse`, `SeriesDetail` |
| Audio and reading | `/radio`, `/music`, `/podcasts`, `/audiobooks`, `/books` | `RadioScreen`, `MusicScreen`, `PodcastsScreen`, `AudiobooksScreen`, `BooksScreen` |
| Specialist hubs | `/documentaries`, `/education`, `/news`, `/sports`, `/culture`, `/gaming`, `/nature-science`, `/language`, `/archives` | Corresponding family screen components |
| Library, artwork and sources | `/library`, `/artwork`, `/manage/artwork`, `/sources`, `/sources/add` | `Library`, `ArtworkLibraryScreen`, `Sources` / source tabs and add flow |
| Search, settings and playback | `/search`, `/settings`, `/settings/:section`, `/watch/:ref`, `/setup`, `*` | `Search`, `Settings`, `Player`, `Setup`, `NotFound` |

Profiles are implemented within Settings and profile-scoped store behavior; they are not a separate route. Shell surfaces, command palette, drawers, contextual menus, modals, player overlays and notifications are mounted interactions rather than standalone routes. The inventory names them; their complete combinations and assistive/input behavior remain open.

### Screen-level assessment summary

| Surface | Implemented now | Material open work / evidence limit | Package owner |
|---|---|---|---|
| Shell, sidebar, header, global overlays | Shared components, route shell, profile menu, command palette, notifications, contextual overlays exist. | Crowded/competing navigation and overlay hierarchy remain; full anchoring, focus, dismissal and route-state coverage is incomplete. | 01 / 04B-06 |
| Home and discovery | Cinematic hero, discovery taxonomy, sample rail, source-aware demo behavior in current unstaged edits. | Large side hub/rail competition, repeated media patterns, discovery claim provenance and broad viewport/state evidence. | 01 / 07 |
| Live TV and Guide | Channel grid/cards, guide, time navigation, schedule geometry, catch-up entry and configuration exist. | Representative design is improved; no physical remote, live source, complete TV capability or native fullscreen evidence. | 02 / 08-09 |
| Movies, series, details and episode dialog | Catalogue, detail, metadata/art and episode flows exist; demo no-stream actions are gated in current edits. | Artwork gaps, regional rating provenance, provider/media identity, local-media edge cases and all action states need evidence. | 02 / 10; 04 / 16A-16C |
| Player and control hub | HLS/DASH/direct/MPEG-TS architecture and player controls exist. | High-detail real content, bright/dark motion, session continuity, supported-display fullscreen and recovery are not verified here. | 02 / 11-12 |
| Music, Radio, Podcasts, Audiobooks, Books | Routes and family screens exist. | Resource-card hierarchy is too uniform; actual source/reader/queue states and accessibility are not comprehensively verified. | 03 / 13-15 |
| Search, library, sources, artwork | Search, scoped library, source management/import/discovery and artwork tools exist. | Search/library hierarchy, information provenance and source/art lifecycle. The 16A-16C architecture is planned, not a delivered provider/cache system. | 04 / 16-16C |
| Settings, appearance and profiles | Extensive settings, theme/material preferences and isolated profile keys exist. | Settings taxonomy, source of capability claims, device-specific audio/video controls and appearance acceptance. | 05 / 17-18 |
| Onboarding | Current Setup and Phase 2 architecture are present. | Expanded gallery and approval are outstanding; no production redesign authorized. Avoid a parallel config engine. | 01 / 06B, coordinated with 04-07 |
| Devices, voice, agent access, Android/TV | Some app capabilities and Android sources exist. | Proposed studios and integrations must be grounded in detectable, supported native capability and consent; physical target verification is absent. | 06-07 / 19-22 |

## 4. Visual craftsmanship and A/B/C comparison

The 26 local captures in `.local/visual-craftsmanship-recovery/` are same-route production-browser comparisons dated 2026-12-05, at 1440x900 for the main set. Six states are compared across each A/B/C direction; the remaining captures are sample-integrity after-states and one isolated native playback capture. The three movie-detail theme captures supplement the comparison in Light appearance. This is a matched comparison gallery, not owner acceptance, and its sample player is an honest no-stream preview. The native image uses a deterministic moving test pattern, not high-detail cinematic media.

| Direction | Material/canvas effect observed | Assessment from the matched gallery |
|---|---|---|
| A: Neutral smoked mineral | Cool-neutral mineral tint; slate canvas `#0b1319`; light canvas `#f0f3f5`. | Most neutral of these three. On the Home captures, A and B are close enough that the environmental change does not establish a clear composition-level preference. Material blur/translucency and layout dominate the perceived result. |
| B: Cool graphite and silver | Cooler blue-gray tint; slate canvas `#0c121a`; light canvas `#eff2f5`. | Slightly cooler/deeper than A, but the current composition reads nearly the same in Home. A/B needs larger, correctly controlled matched states and owner review before any default decision. |
| C: Warm mineral with restrained amber | Warm tint; slate canvas `#171009`; light canvas `#f4f1ee`. | The warm canvas is conspicuous around cool slate surfaces. This makes the temperature split observable, but the result can read as a warm shell surrounding a separate cool interface. This is a design risk, not an automatic token defect. |

Across the set, Spatial Glass supplies translucent shells and layered controls over a dark canvas, and the cinematic Home hero has a recognizable first read. The same gallery still shows open craft issues: fixed dense sidebar, excessive repeated card geometry, inconsistent visual emphasis, small supporting type, uneven text clipping, over-compressed controls and surfaces that read as outlined panels more than light-dependent glass. Artwork presentation varies in quality and some sample cards show blank artwork. Utility overlays compete with content. The player screenshot proves test-pattern playback controls only, not legibility over bright/detailed movement.

Appearance coverage is not sufficient for a global visual decision. Dark comparison includes Home, Guide, movie detail, Settings, context menu and player controls; Light comparison has matched movie detail only. Desktop is the primary A/B/C viewport. The gallery does not establish responsive or TV-distance suitability across all routes. Stage 03C/04A screenshots and captured-state records give wider representative evidence, but narrow behavior, native window chrome, remote/gamepad, actual hardware, screen readers, large text and reduced transparency are not exhaustively tested. Keep the palette unchanged pending owner decision; finish craft via hierarchy, spacing, alignment, typography, image treatment, material roles and interaction states within the approved token system.

## 5. Functional truth and defects

### KUI-AUD-001, 002 and 008

The current unstaged remediation is substantive and is covered by the passing test gate. Source diff and `INFO-INTEGRITY-REMEDIATION.md` document:

- Sample activity labels and separation from personal history; sample data is suppressed from outbound client-library sync paths.
- Watch/resume/context actions are conditional on a real playable source; scheduled programming is distinct from current playback; sample routes present details rather than fake playback.
- Browser storage reports unavailable/empty measurement instead of the former fabricated 620 GB figure.

Retain these changes. The findings are still partial/open in the register until real-source and native/profile acceptance evidence is recorded. Tests do not verify a user's real profile or remote synchronization account, and this audit did not access those data.

### High-priority and material findings

| ID / priority | Finding and source | Evidence and remediation | Owner |
|---|---|---|---|
| KUI-AUD-001 / P1 | Synthetic history can be confused with personal history: `src/state/store.tsx`, `src/screens/Home.tsx`, `src/screens/Library.tsx`, `src/screens/SeriesDetail.tsx`, episode dialog and client sync. | Current edits/tests address disclosure and data-flow separation. Verify sample on/off through mounted Home, detail, dialog, library, profile storage and sync with isolated accounts. Do not close based on unit tests alone. | 01 / 07, 02 / 10, 04 / 16C |
| KUI-AUD-002 / P1 | Playback affordance can imply unavailable playback: `Home`, `SeriesDetail`, `Tiles`, `EpisodeDetailModal`, `Player`. | Current edits suppress no-source sample Watch/Resume/Play paths. Exercise sample, no source, real source, connecting, playing, failed and resumed states, checking destination and feedback. | 01 / 07, 02 / 10-11 |
| KUI-AUD-008 / P1 | Browser fallback presented fabricated host disk capacity: `src/lib/native.ts`, `src/screens/Home.tsx`. | Current edit returns unavailable/empty browser measurement. Verify browser and native reporting separately; avoid claiming device storage without native measurement. | 01 / 07, 05 / 17B |
| KUI-AUD-003 / P2 | Blank episode/recommendation artwork in series detail: `src/screens/SeriesDetail.tsx`, `src/components/Tiles.tsx`. | Existing screenshot SG-36 and route audit. Repair source identity or use designed fallback; no new generated image without owner approval. | 02 / 10, 04 / 16A-16B |
| KUI-AUD-004 / P2 | Resource cards flatten distinct listening, reading, dataset and catalogue jobs: `src/components/ResourceCard.tsx`, `.css`, `src/screens/*`. | Existing SG-15-SG-28 representative evidence. Preserve shared controls but tailor the primary metadata and task to media family; cover actual resource states. | 03 / 13-15 |
| KUI-AUD-005 / P2 | Setup progress was clipped at 320px: `src/screens/Setup.tsx`, `Setup.css`. | Historical 320/375 evidence. Recheck after shared-system work and confirm full accessible step names/focus. | 01 / 06B |
| KUI-AUD-006 / review | Canvas and surfaces vary strongly in temperature: `src/lib/theme.ts`, `src/styles/global.css`. | 26-capture A/B/C gallery and computed token values; owner review required. Do not unilaterally change palette. | 01 / 01-04A |
| KUI-AUD-007 / P2 | Discovery cards make provider assurances without visible proof: `src/data/discoveredResources.ts`, `ResourceCard`. | Source-risk observation, not independently verified. Attribute claims to source or add dated verification method. | 02 / 12; 04 / 16A |
| KUI-AUD-009 / P2 | Guide category rail edge clipping: `src/screens/LiveTV.tsx`, `LiveTV.css`. | Captured SG-08/44/45. Reflow or provide discoverable scroll affordance and test focus progression at narrow widths. | 02 / 08 |
| KUI-AUD-010 / P2 | Dense overlay action hierarchy: `MediaContextMenu`, shared context menu, Guide Tools/Filters. | Direct screenshot evidence; full keyboard anchoring, submenu, focus restoration and dismissal matrix remains unverified. | 01 / 05, 02 / 08 |
| KUI-AUD-011 / P2 | Resource metadata/action wrapping at compact card widths: `ResourceCard.tsx/.css`. | Screenshot SG-18/20. Improve responsive hierarchy and test long labels/large text. | 03 / 13-15, 04 / 16C |
| KUI-AUD-012 / P3 | Duplicate Add Source action in empty Sources view: `src/screens/Sources.tsx`, `PageHeader`. | Direct SG-30 screenshot. One contextual primary action for empty state; distinguish header function when populated. | 04 / 16C |
| KUI-AUD-013 / P2 | Settings presents a long flat set of destinations: `src/screens/Settings.tsx/.css`. | SG-33/35. Group by user goals, preserve deep links and show unsupported capabilities truthfully. | 05 / 17A-17B |
| KUI-AUD-014 / P2 | Library chart uses literal colors and competes with personal content: `src/screens/Library.tsx`. | SG-29 and source inspection. Semantic tokens, non-color labels, clear sample provenance and content-first priority. | 04 / 16C, 01 / 01-03 |

Also carry forward rather than duplicate: open geometry/colour/material findings in [DEFECT-REGISTER.json](DEFECT-REGISTER.json), all 22 source-reported artwork/information observations, the missing original independent 66 findings, route coverage gaps, player continuity, overlay state coverage and unverified native/hardware behavior. The public rating badge component contains BBFC and MPA SVGs for a limited rating set and a text TV rating fallback (`src/components/AgeRatingBadge.tsx`, `public/assets/ratings/`). This is better than AI substitution for those mapped values, but it does not establish that every displayed rating has correct regional authority, source provenance, licensing or matching UI context. Audit data provenance before adding or replacing any rating artwork; do not substitute generated logos.

The source and visual audits also report crowded/flat discovery, sparse secondary screens, Home rail competition, settings density, artwork-header clipping, inconsistent material relationships and blank or generic art. Use the existing stable defect IDs and state checklist instead of minting near-duplicate defects. The [Package 01 report](PACKAGE-01-REPORT.md), [Package 02 report](PACKAGE-02-REPORT.md), [visual audit](SCREEN-BY-SCREEN-VISUAL-AUDIT.md), [information architecture audit](INFORMATION-ARCHITECTURE-AUDIT.md), and [craftsmanship recovery plan](VISUAL-CRAFTSMANSHIP-RECOVERY-PLAN.md) retain their route-specific details.

## 6. Shared design system and onboarding coordination

Stage 06B remains on the Phase 2 experience architecture. Its durable dependencies are the application shell and design tokens/materials; existing preference and profile scopes; existing sources, guide and connector services; credential handling; capability checks; and stage-specific feature implementation. Onboarding should route users to those systems and gather decisions through them. It must not create a second configuration, credential, source, profile or integration engine.

The current proposal is **refined Adaptive Hybrid**: use the stronger cinematic welcome composition from the later living-room concept, then use Spatial Configuration Studio's structured, contextual configuration approach. It remains a recommendation, not approval. The committed gallery contains three welcome concepts only. The later untracked `onboarding-phase3/assets/welcome-environment.png` is not approval. The expanded gallery still needs complete responsive compositions for the proposed nine surfaces, linked flows, empty/error/permission states, and shared design-system treatment. No production onboarding redesign starts before owner approval of that expanded gallery.

The onboarding blueprint's entry paths, TV/audio capabilities, imports, account connections, backup, migration, review and completion states should be reconciled against present support as follows: M3U/XMLTV and supported portal flows are real but conditional; source discovery reads user-supplied indexes and never hardcodes providers; external service/account connections vary by integration and scope; audio/display calibration and physical input depend on native capability; restore/migration choices require preview and explicit apply; demo/sample content is optional and segregated. Mark each integration as implemented, partial, proposed or unsupported in UI. Never imply a connected account, detected device, capability, permission or background progress until observed.

## 7. Package dependency and ownership matrix

| Package | Stages and accountable area | Prerequisites/dependencies | Capability/evidence status |
|---|---|---|---|
| 01 | 04A, 04B, 05, 06, 06B, 07: design foundation, controls/overlays, shell, onboarding, Home/discovery | Shared tokens/material/geometry; existing route/state services; visual approval for palette and expanded onboarding gallery. | Implementation reports and screenshots exist. Palette, independent acceptance, complete overlay matrix, exhaustive route and accessibility evidence remain open. Onboarding production redesign is blocked on gallery approval. |
| 02 | 08-12: Guide, channels, catch-up/DVR, cinema, player and control hub | 01 shared components; native playback/capabilities; 04 metadata/art identity; profile/sample truth. | Package report and broad browser/unit coverage. Real stream/high-detail presentation, fullscreen on supported display, native scheduling, conflict/recovery, physical remote and all customization combinations remain open. |
| 03 | 13-15: audio, reading, specialist media | 01 components; 04 source/art/identity; 05 audio hardware; Package 07 input targets. | The [specialist support register](SPECIALIST-MEDIA-SUPPORT-REGISTER.md) now records candidate scope. Authored-fixture audio and local Reader surfaces have bounded implementation evidence; whole audio, media, provider and physical-device acceptance is not implied. |
| 04 | 16, 16A-16C: providers, identity, metadata, artwork, cache, library and Sources | Native guarded fetch/security; existing source store and profile scoping; shared artwork/material components; Package 02/03 consumers. | [Library](PACKAGE-04-LIBRARY-DESIGN.md) and [Sources and Artwork Manager](PACKAGE-04-SOURCES-ARTWORK-DESIGN.md) have explicit designs. Identity, cache lifecycle, native real-provider and artwork-rights acceptance remain separate. |
| 05 | 17, 17A-17B, 18: Settings, Appearance, audio/speaker/display/video and voice studios | 01 token/theme services; native detected-capability APIs; explicit permissions; 02 player states; 07 devices. | The [Settings architecture](PACKAGE-05-SETTINGS-ARCHITECTURE.md) now defines permanent studio owners and Setup handoffs. Native output/readback, some calibration, device and microphone capabilities remain conditional. |
| 06 | 19, 20, 20A-20B: agents, integrations, Control Centre, devices, sound/ambient feedback | Consent and secure service boundaries; native command model; 05 microphone; 07 devices; 01 overlay/token system. | Mostly roadmap. No chatbot, agent, service activation or sound behavior should be represented as connected/effective without actual implementation. |
| 07 | 21-22: Android/Remote, Smart TV/TV Box/Fire TV | Device pairing and capability model; shared navigation; 02 player; 05 output capability; physical hardware. | Android code exists, full Kinora Remote and TV experiences remain planned; emulator/browser is not device acceptance. |
| 08 | 23-24: integrated accessibility/performance/security/acceptance | All packages and production acceptance artifacts; supported device matrix; owner and independent review. | Planned. Unit tests and representative screenshots do not constitute final acceptance. |

The package sequence is a coordination boundary, not a claim that every component in an earlier report is complete. Feature teams should own behavior; Package 01 owns shared visual primitives; Packages 04/05 own provider and device capability truth; Package 08 owns cross-package acceptance evidence. Preserve Rust/native security rules in the repository instructions.

### Package retention update: 13 December 2026

Original #033 is Player UI Redesign B09, the requirement to preserve the plans for Packages 03–08. The ownership/dependency table above retains every package, including consent and device work in 06, Android/mobile Remote and TV targets in 07, and independent integrated acceptance in 08. The existing [programme roadmap](PROGRAMME-ROADMAP.md) still sequences these jobs; no step is removed or described as release-ready. See original rows #252 and #257 in the [independent disposition](../../release/v0.6.2-275-row-disposition.md) for narrow authored audio and Reader implementation evidence, not completion of Package 03.

This closes only plan retention. It does not close any package, defer the owner's current original backlog, or authorize deployment. Original #054 uses the same short ID in a different conversation, Write staging prompt B09, and still requires separately verified protected promotion and rollback.

## 8. Test and evidence register

| Check | Result on current tree | What it proves / does not prove |
|---|---|---|
| `npm run test:gate` | **Passed**, exit 0 at HEAD `514094b`, with current unstaged edits present. Repo guard covered 1,052 files; Markdown/version/changelog passed; TypeScript passed; performance budget 5/5; Vitest 197 files / 1,510 tests passed; schedule tests 23/23 in each of London, New York and Auckland; Rust format and clippy passed; Rust 296 passed, 1 ignored; updater verifier 3/3 passed. | Local gate status for this checkout, not a clean-commit CI result, release build, real-source behavior, data privacy acceptance or native device proof. Release rejection messages are expected negative fixtures. |
| Native smoke within gate | **Skipped**, no active debug binary plus loopback fixture server on port 18765. | No new native runtime result. Prior reports' native captures remain historical evidence with stated scope. |
| Existing visual gallery | 26 comparison captures, 1440x900 primary, 3 directions, theme supplement and isolated native test-pattern image. | Matched visual comparison only; no default selection, no full responsive/TV/accessibility matrix, and no real high-detail playback. |
| Existing programme evidence | 45 route/overlay states in the scorecard at 4.7/10 mean; 41 route entries/203 captured state records in the wider inventory; Package reports and stage reports. | Representative browser evidence and code-based audit. Inventory explicitly records most requested checklist items as representative rather than direct and some not captured. |
| Real user data and sources | Not inspected or changed in this audit. | This audit cannot independently certify an existing user's stored data; isolated tests do not prove real profile isolation or third-party synchronization. |
| Physical/native verification | No fullscreen-capable physical display, hardware decoder, remote/gamepad, screen reader or high-detail live media exercised in this run. | These remain required evidence, not passes. |

No screenshot or report is described as a real stream. The existing deterministic native capture is a moving SMPTE fixture only. The previous Package 01 report says fullscreen returned false under Xvfb; the Package 02 report says local native smoke skipped. Neither establishes fullscreen failure on supported hardware or success there. The high-detail programme presentation, dark-to-bright motion contrast and playback continuity while overlays are active remain open.

## 9. Owner decision register

| Decision | Current state | Decision needed before |
|---|---|---|
| A/B/C environment direction and exact Spatial Glass default | Open. Three directions remain comparison-only; user tint/accent preferences remain supported. | Any global palette/default change or acceptance of the Spatial Glass appearance. |
| Expanded Stage 06B gallery and refined Adaptive Hybrid | Direction is a working recommendation only; expanded nine-surface gallery not approved. | Production onboarding redesign. |
| Onboarding profile scope, sample/restore semantics, optional integrations and platform targets | Individual architecture questions are listed in `ONBOARDING-PHASE-2-ARCHITECTURE.md`; not resolved by this audit. | Detailed flow and capability promises. |
| Original independent 66 findings | Source register unavailable in current repo; cannot classify or claim closed. | Final defect reconciliation. |
| Package authorisation and independent acceptance | Bounded source/design evidence for Packages 03–05 is linked in Section 7; remaining specification, implementation and independent visual/release acceptance stay open. | Future production changes according to roadmap and release gates. |
| Rating provenance and source guarantees | Assets exist for a limited rating set; complete regional/source provenance and third-party claims are not verified. | Adding/replacing rating assets or presenting claims as Kinora-verified. |

## 10. Prioritised implementation and verification roadmap

This ordering coordinates work; it grants no new implementation authorization.

1. **Close the present integrity handoff:** retain unstaged KUI-AUD-001/002/008 edits, complete isolated mounted-state acceptance across Home/detail/dialog/Library/Local Media, sample on/off and profile/sync boundaries, then update the stable register only with evidence. Verify reported browser storage remains unavailable, and native measurement is truly native.
2. **Complete shared design acceptance before broad rollout:** owner reviews A/B/C and picks or declines a default; validate one approved reference across shell, Home, Guide, Settings, overlays and player in Light/Dark, with resolved token/composite evidence. Continue craftsmanship corrections without inventing another generic card redesign.
3. **Package 01 gaps:** resolve high-impact overlay, focus, route, narrow-width and accessibility findings; settle expanded Stage 06B gallery with all nine surfaces and responsive/error/permission states. Only after approval implement onboarding against existing preference/source/profile/credential/capability services.
4. **Package 02 verification:** native real-source playback, high-detail and bright/dark motion, fullscreen on supported native display, overlay continuity and failure/recovery; DVR scheduling/conflict/storage; configuration matrix; keyboard/screen-reader/remote/gamepad. Keep duration and schedule correctness tests intact.
5. **Create technical specifications for Packages 03-07 before production expansion:** map real providers/readers/devices, dependencies and unsupported states; use staged approvals. Do not create empty screens or claim hardware integration from a preference control.
6. **Package 08 cross-device acceptance:** comprehensive direct route/state inventory, real and sample profile separation, accessibility and large text, reduced motion/transparency, performance/memory on named hardware, security/privacy and independent disposition. Only then prepare final acceptance/release work.

Stable route and component findings remain in [the defect register](DEFECT-REGISTER.md) and detailed route audit, not duplicated in a new ID namespace. Keep package evidence linked to actual commit, build, fixture, viewport, appearance and input mode; mark unknown or unavailable states plainly.

## 11. Limitations and risk

This is a source, documentation, test-gate and existing-gallery reconciliation on a dirty `v0.6.2` checkout. The gate passed on the working tree, not on a commit produced by this audit. No application source, preference, palette, real source, profile archive, version, branch or release was changed. Existing uncommitted changes remain the owner's work. Visual acceptance is not granted. Native smoke did not execute; physical hardware, true high-detail programme media, complete screen-reader and remote operation, large text across all routes and the original independent 66 finding source remain unverified or unavailable.

## Current frontend refinement update (2026-12-05)

The owner has now authorised implementation across the main application while Chat 2 retains Setup and onboarding ownership. This update continues on branch `v0.6.2` at version 0.6.2; it does not change the earlier baseline observations or close the independent review.

The active worktree now also contains shared media interaction and responsive fixes, rating-source handling, discovery-claim wording, native fullscreen state handling and category layout changes. The complete path list is in `git status`; preserve all pre-existing Chat 1/Chat 2 work and do not stage it implicitly. Targeted UI tests and `npm run typecheck` pass. With `KINORA_ALLOW_UNTRACKED=1` for existing intentional untracked evidence, `npm run test:gate` now passes: repository guard, Markdown lint, version/changelog, typecheck, performance budgets, 198 Vitest files / 1,516 tests, 23 schedule tests in each of three timezones, and Rust 296 passed / 1 ignored plus updater verifier 3/3. `npm run build` also passes. The gate skipped native smoke because its isolated runtime fixture was offline.

A current isolated Chromium gallery is at `.local/frontend-refinement/index.html`, with 40 concrete 1440x900 route captures and eight 390x844 captures. The screenshots are from sample data, not personal sources. Compact movie and series detail captures verify the header/content boundary after the responsive fix; the examined page width remains 390px. These captures are not native Tauri evidence or independent visual acceptance. Settled spot checks at 320, 375, 390, 768 and 1280px covered Movies, movie detail, series detail and Radio; a 320px Movies overflow/clipped-hero issue was corrected and captured. This does not establish every route at every viewport. The production build succeeds but reports a 1.7 MB minified entry chunk, which this pass did not attribute or split.

Source findings and implementation limits are recorded in the existing `DEFECT-REGISTER.json` and `DEFECT-REGISTER.md`. Original KUI IDs and the original independent 66 findings were not overwritten; the latter remain unavailable and unreconciled. Broad component/style review, provider classification provenance, rating asset usage rights, full screen-reader and remote testing, real playback presentation and native fullscreen smoke are still open. Setup was captured read-only and remains assigned to Chat 2.
