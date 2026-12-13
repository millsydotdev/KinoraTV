# Workgroup 01 - independent repository reconciliation

**Review date:** 2026-12-07
**Repository:** `millsydotdev/KinoraTV`
**Branch / application:** `v0.6.2` / `0.6.2`
**Verified baseline:** `4cb0122aeea3a3be6ef470bfb3f3d8509623e87f` (local `HEAD` equals freshly fetched `origin/v0.6.2`)
**Latest source-code commit:** `dc31a9a40394e87edc35e1941b6136cd3a0dafbf`; later commits through the verified baseline only update programme and inventory documentation.

This is a current-source reconciliation, not independent acceptance. It preserves existing stage IDs, historical evidence, package findings, and the inaccessible original 66-finding report. Findings remain in their existing registers.

## Method and limits

The review reconciled the current branch with the UI/source census, screen-state checklist, material role and declaration registers, visual and functional defect registers, stage/package reports, integration capability matrix, media compatibility matrix, platform support matrix, native smoke report, and current source for material resolution, the shared Card, Home setup banner, and guided-tour host. It also checked the ancestry of independent checkpoint `538dbb3acc1d068479cf7ae76d81e30e1e4fdbc0`; that checkpoint is an ancestor of this branch.

A fresh production-preview browser run used `http://127.0.0.1:5199` in isolated Playwright context `kinora-wg01-baseline`. It deferred setup only inside that isolated context, launched the existing Getting Started tour, captured desktop and mobile tour states, read their computed styles, and checked browser console errors. No real profile, source, credential, media service, or personal data was used. The browser reported zero errors and warnings for this run. This does not verify native rendering, physical inputs, assistive technology, or all conditional application states.

## Current source inventory

`UI-INVENTORY.json` currently records the source census at `d343ad3`, the latest code baseline before the documentation-only commits. Its counts remain the current counts at `4cb0122`:

| Surface | Current inventory |
|---|---:|
| Router declarations | 43, including 1 development route |
| Production route elements | 42 including the catch-all; 41 explicit production path patterns |
| Screen modules | 37, including 1 development-only Material Lab module |
| Component-directory TSX modules | 99 |
| Relative component import edges | 447 across 97 of 99 modules |
| Frontend stylesheets | 94 |
| Rust source files | 33 |
| Interface records | 147 |
| Canonical requested-surface checklist | 779 items |
| Historical captured-state records | 203 |

The source inventory distinguishes route aliases, nested Library/Sources tabs, the development-only Material Lab, and inline Add Source UI. It does not prove conditional mounts or runtime reachability. `ZappingOverlay` is intentionally retired and replaced by the Player Broadcast Hub, with a player test covering the retired behavior. `PlayerNowNextBar` has no production importer and only isolated component tests; its intended product disposition remains open. Direct import edges are not proof that a component is rendered.

The source-to-route closure is now recorded in `SOURCE-ROUTE-MOUNT-MAP.json`: 43 route elements (41 explicit production paths including the `/guide` redirect, one development-only Material Lab route, and one fallback); 87 of 99 component modules are transitively reachable from a production route source; 10 more are reachable from App shell/global sources; `ZappingOverlay` is retired; and `PlayerNowNextBar` is the sole unresolved unreferenced component. This resolves static route-family ancestry, but not conditional mount rules, dynamic capability paths, or runtime reachability.

## Existing register map

| Required register | Existing authority | Reconciliation |
|---|---|---|
| Frontend and route inventory | `UI-INVENTORY.json`, `UI-INVENTORY.md`, `SOURCE-ROUTE-MOUNT-MAP.json` | Route-family source closure and module disposition are mapped; conditional mount and runtime reachability remain partial. |
| Material adoption | `MATERIAL-ROLE-REGISTER.json`, `MATERIAL-SURFACE-INVENTORY.json` | 35 roles: 6 runtime-verified, 20 integrated but runtime-unverified, 5 partial, 4 prepared for future. The declaration census has 4,242 candidates, of which 1 is individually reviewed. |
| Component adoption | Component records in `UI-INVENTORY.json`; `SOURCE-ROUTE-MOUNT-MAP.json` | 447 direct import edges, 87 route-reachable components, 10 App-shell/global components, one retired component and one unresolved component are recorded; individual primitive exports, conditional mounts and runtime ownership remain open. |
| Screen and interaction inventory | `UI-INVENTORY.json`, `UI-STATE-CHECKLIST.json` | 779 canonical items and historical evidence are retained; evidence provenance is explicit. |
| Visual defects | `VISUAL-REMEDIATION-REGISTER.json`, visual items in `DEFECT-REGISTER.json` | Existing findings remain authoritative. This reconciliation adds KUI-AUD-015 for the current rendered tour treatment. |
| Functional defects | `DEFECT-REGISTER.json` | Corrected, partial, source-risk, and open findings are separated; the original independent 66 remain unavailable and unreconciled. |
| Missing features and future work | `candidateMissingInterfaces` in `UI-INVENTORY.json`, `PROGRAMME-ROADMAP.md` | Candidate interfaces and roadmap stages exist; the expanded Phase 01 workgroups are mapped below without renumbering stages. |
| Integration capability | `docs/INTEGRATION-CAPABILITY-MATRIX.md` | Existing capability rows are preserved; adapters, browser previews, local tests, and live services remain distinct evidence levels. |
| Media compatibility | `docs/SOURCE_MEDIA_ARTWORK_COMPATIBILITY.md`, `docs/release/platform-support-matrix.md` | Existing media and platform matrices remain the authorities; they do not prove every codec, reader, device output, or operation. |
| Platform capability | `docs/release/platform-support-matrix.md`, `docs/INTEGRATION-CAPABILITY-MATRIX.md` | Advertised, detected, available, and exercised capabilities remain separate. |
| Architectural opportunities | `PROGRAMME-ROADMAP.md`, `RENDERING-ARCHITECTURE-DECISION.md`, `DEFECT-REGISTER.json` | Hypotheses remain hypotheses until source trace or comparative evidence confirms them. |
| Accessibility and input | New `ACCESSIBILITY-REGISTER.json`; per-screen scope remains `UI-STATE-CHECKLIST.json` | Cross-surface criteria are now listed with stable IDs and explicit verification limits. Current dispositions are 8 partial and 5 unverified, not a conformance claim. |
| Production verification | `UI-STATE-CHECKLIST.json`, stage evidence, `NATIVE-SMOKE-RESULTS.md` | Browser and native evidence are kept separate; native smoke was skipped when its isolated fixture was offline. |

## Source identity and historical separation

- [Original-row disposition](../../release/v0.6.2-275-row-disposition.md): validated the complete, unique 001–275 local ordinal set. Preserve the conversation and exact local ID together; repeated local labels alone are not durable identities. For example, Design streaming app UI S07 is the historical gated updater job, while Sidebar redesign plan S07.3 is audio transport and seekability. A passing result for one cannot satisfy the other.
- [Historical issue checklist](../../release/v0.6.2-issue-checklist.md): validated 114 distinct KIN identifiers and matching repository links for issues 6–119; issue 4 and PR 130 are tracked outside the set. This is a historical source mapping, not current hosted status.
- [Programme crosswalk](MASTER-REQUIREMENTS-REGISTER.json): verified 45 unique requirement groups and 11 conversation-scope entries. These groups, the 275 original ordinals, and the 114 historical issue links are distinct records, not additive completion counts.
- [Current defect register](DEFECT-REGISTER.json): keep product findings and their source evidence as recorded. The original independent 66 are machine-marked not available and unclassified, and they remain unavailable. Do not map them to the 114 issues, reconstruct them from screenshots or count them accepted.
- Build or runtime evidence may supersede a historical implementation observation only for the exact source, revision and exercised states recorded. Preserve unresolved dependencies and release approval boundaries; this reconciliation changes no issue, source, acceptance status or release.

## Independent review targets reconciled

| Review target | Current source evidence | Disposition |
|---|---|---|
| Material presets, roles, defaults, and constraints | `src/lib/material.ts` has 11 presets and 35 registered surfaces. The Spatial defaults remain content 0.94, Settings 0.87, dialog 0.88, and tour guidance 0.76. The per-surface floors include content 0.84 and Settings 0.86; they are not a universal opacity floor. Dense role blur scale is 0. The register has 31 connected roles, of which only 6 have runtime-verified evidence. | Reconciled. These values are configuration constraints, not proof of good composition. Preserve and investigate in Workgroups 02-05. |
| Selective optical effects and CSS precedence | `src/styles/global.css` contains material composition selectors, explicit high-contrast/fallback overrides, and `!important` rules. Material composition remains CSS over semantic DOM. | Source-confirmed; cascade, compositing and platform behavior still need full mounted-surface review. Do not treat every `!important` as a defect without tracing its accessibility/fallback purpose. |
| Duplicate component systems | Legacy `.btn` and design-system button classes coexist; shared Card is used alongside legacy card surfaces; custom dialogs and overlays remain alongside primitives. | Source-confirmed architecture debt. Consolidation must preserve semantic controls, API behavior, and cinematic exceptions. |
| Home setup banner material ownership | `HomeLiveTvSetupBanner` uses shared `Card` with `variant="surface"`; `Card` applies `material-surface` and the registered `content` role. Banner CSS now uses the geometry token and a narrow accent marker; it does not independently paint its main background, border, or shadow as claimed at the older review point. | Earlier finding is stale in that form. The current content role is registered but marked runtime-unverified; its role suitability and rendered states remain open in the material matrix. No isolated cosmetic defect was added. |
| Guided-tour architecture | The host now uses the `tourGuidance` role, target-derived corner radius, 380px default / 320px side callout widths, actual callout measurement, `ResizeObserver`, route/scroll/resize handling, stable step IDs, resumable statuses, and explicit information/explore/navigate/activate policies. Its MutationObserver still observes body subtree child changes and selected attributes. The SVG spotlight still uses a single cutout, a 40% scrim, an accent stroke/glow, and a pointer-transparent overlay. | Several original source claims (68% scrim, fixed 300px panel, fixed target radius, cleared completion) are outdated. Current source and rendered evidence still show a broad dim, accent-led ring, one-target focus, and anchored-card presentation. `KUI-AUD-015` records the present visual gap; multiple tour presentation modes and full input/accessibility validation remain open. |
| Additional functional integrity targets | Clipboard failure reporting, Watchlist/Favourites action labels, progress normalization, reader preference profile scope, and GenreCard portrait geometry have existing remediation entries. The lifecycle helper no longer treats unverified HLS/audio as playable but has no production caller. | Corrections are recorded in the defect register and onboarding ledger. The relevant limits remain: no native clipboard/live OAuth or real playback verification; `GenreCard` portrait has no production caller; broad overlay focus/Back ownership remains source-trace-pending. |
| Original independent 66 findings | The original finding files are unavailable. The current defect register contains other historical IDs and does not reconstruct them. | Blocked/unreconciled. Do not fabricate or relabel other defects as those 66. |

## Current rendered tour evidence

The current production-preview captures are in `onboarding-phase01-evidence/`:

- `wg01-current-tour-1440x900.png`
- `wg01-current-tour-375x812.png`

At 375x812 the target button measures 44x44px. The callout is at x=12, y=67, and measures 351x338px. Computed callout values were a 16px radius, 0.76 alpha, `saturate(1.26) blur(22px)`, and z-index 202. The target ring computed to the current accent color with a roughly 3px animated stroke; the full-viewport shade computed to 40% black. The SVG overlay has `pointer-events: none`, so it does not itself block target input. The accessibility snapshot exposed a labelled Guided tour region, a Tour progress progressbar, heading, and polite live description. Browser console errors and warnings were zero.

This demonstrates current browser rendering and several useful semantics. It also confirms that the treatment still depends strongly on overall dimming and an accent ring, while the screen behind the tour is difficult to read. It is not evidence of keyboard-only completion, screen-reader usability, remote operation, native composition, reduced-transparency behavior, or successful activation of every tour target.

## Workgroup 01 disposition

**Partial, in progress.** The repository has extensive existing inventories and evidence, and this reconciliation updates stale claims at the present source baseline. Static route-family ancestry is now mapped, but conditional state coverage, current verification coverage, accessibility outcomes and cross-register reconciliation remain incomplete. The original 66 findings are unavailable and remain unreconstructed. Native/physical and assistive input evidence is also incomplete. Workgroup 02 rendering research remains the next dependency before substantial onboarding or tour visual implementation.

## Current first-run verification addendum (2026-12-07)

The latest published source commit is `f15f1c3317cfaa0df5a05c19bbcc5812a24f54c3`, which follows this report's `4cb0122aeea3a3be6ef470bfb3f3d8509623e87f` baseline through documentation-only commits. A fresh isolated Chromium run captured first-run `/setup` at 780x966. The complete run record and evidence hashes are in `UI-STATE-CHECKLIST.json` and `onboarding-phase01-evidence/README.md`.

The document width equals the viewport and the browser reports zero console errors and warnings. The Sample Preview button overlaps the Music & Radio card by 105.296875x38 CSS pixels, including part of the label. This is recorded as `KUI-AUD-016`; the source currently positions the preview absolutely at 50% of the welcome region and only hides it at widths up to 600px. Keyboard, touch, alternate responsive widths, TV layout, native rendering and assistive technology were not verified. KUI-INV-002 is partial after this single direct current-source record; Workgroup 01 remains partial overall.

## KUI-AUD-016 implementation candidate (2026-12-07)

At worktree baseline `eea3e571ef0d3127e98f2e5af9484f47fbebea6c`, the reported positioning rule is unchanged from the 780x966 capture. `src/screens/Setup.css` now reflows the Sample Preview pill after the Welcome content at widths up to 900px, keeping it visible and outside the interest hit areas; `scripts/e2e/setup-studio.browser.mjs` adds a 780px viewport and asserts the geometry, forward/reverse keyboard order after Set up later, and visible keyboard focus. At 3840px, the browser check rasterizes the production gradient layer and checks its rendered edge against the calculated artwork edge, avoiding assumptions about CSSOM serialization of mixed percentage/length stops. The button markup and action are unchanged.

`node --check` for both browser-script modules, the focused `scripts/e2e/first-css-background-layer.test.mjs` (1 test), `git diff --check`, the focused `src/screens/Setup.test.tsx` suite (23 tests), and `npm run typecheck` pass. The missing locked dependencies were restored using `npm ci --ignore-scripts --no-audit --no-fund`. Browser geometry, keyboard, and rendered-pixel assertions have not run because the shared Fedora browser slot is unavailable. `KUI-AUD-016` remains open pending those assertions and the registered 320-1920px viewport, pointer, keyboard, touch, text-scaling, TV, and assistive-technology review. Owner: Phase 01 Workgroups 02-06 and 09. Next gate: Lead assigns the browser window; no native run is needed for this CSS candidate.

## A12 / P09.5 lifecycle checkpoint (2026-12-07)

Existing Setup coverage already exercises saved-checkpoint resume, Save and leave, cancellation, source errors, and store-level persistence retry. Added a screen-level regression in `src/screens/Setup.test.tsx`: an Easy Setup progress write fails, the recovery alert preserves the in-session changes, and retry resumes the same `easy` / `appearance` checkpoint durably. Focused verification: `npx vitest run src/screens/Setup.test.tsx` (24 tests passed). No shared Guide state file or production lifecycle code changed in that checkpoint. Remaining acceptance: broader profile-switch transitions, native/offline and interrupted-startup scenarios, plus the wider A12 journey matrix have not been tested.

Follow-up profile persistence coverage in `src/state/profileStoreIsolation.test.tsx` verifies Easy Setup progress remains with the primary profile while a second profile's Advanced Setup progress is independently saved and restored after switching. Paired with the What's New deferral storage-failure regression, `npx vitest run src/state/profileStoreIsolation.test.tsx src/lib/changelog.test.ts` passes (14 tests); `npm run typecheck` passes. No onboarding production logic changed in this fallback slice.

Recovery continuation fix: “Continue this session” now grants a session-only Setup redirect bypass for the active profile while leaving its `recovery_required` status and unreadable storage record untouched. The automatic Setup offer is also tracked once per profile per launch, so another unfinished profile can receive its own first-run route after switching. Store, screen, and onboarding regressions cover the state, preserved bytes, navigation, profile isolation and offer eligibility; the combined focused suite passes 53 tests and `npm run typecheck` passes. Native, restart, and full App-shell routing checks remain open.

P09.6 / 01L / KMR-ONBOARD-PRODUCTION-001 vault-recovery checkpoint: after `reloadPodcastProfile` successfully parses data from the encrypted native vault, it clears that profile's failed-migration write block. Before this, a backup restore could load recovered data in memory while later podcast saves remained blocked. `src/state/podcastSubscriptions.native.test.ts` reproduces failed migration, successful validated vault reload, and a subsequent queue write. The focused suite passes (4 tests), `npm run typecheck` passes, and `npm audit` reports zero vulnerabilities. Native restore UI and rollback-failure execution remain unverified; P09.6 and 01L stay partial.

P09.3 / P09.5 / 01E / KMR-ONBOARD-PRODUCTION-001 async guide completion checkpoint: a successfully fetched guide now reports `completed` directly to the existing workflow rather than relying on a pre-save `store.guides.length` snapshot. `src/screens/Setup.test.tsx` delays the fetch, switches profiles, resolves it, then verifies the original profile records the guide as completed while the new profile remains at Welcome. Focused Setup and theme checks pass (100 tests); `npm run typecheck` passes. Other async profile-switch paths and live native-source outcomes remain open.

## P10.8 / P10.9 tour checkpoint (2026-12-07)

`src/components/GuidedTourHost.test.tsx` now asserts that reaching and skipping the real source-type step leaves its action untouched; tour route navigation does not submit or choose a source. `src/lib/onboardingLearning.test.ts` verifies distinct skipped/deferred/paused status and stable step IDs in separate profile records. Focused verification: `npx vitest run src/components/GuidedTourHost.test.tsx src/lib/onboardingLearning.test.ts` (16 tests passed). No production tour logic changed. Remaining acceptance: UI has Pause and End controls, while skipped steps advance as `in_progress`; it has no distinct defer-tour action. Confirmation, restore, credential, microphone, pairing, and agent actions have no current tour targets, so they were not activated or runtime-tested here.

Follow-up P10.7 coverage in `src/components/GuidedTourHost.test.tsx` verifies progress ordering through Back, Skip, Pause, Resume and Finish, including stable `stepId` persistence. Focused verification: `npx vitest run src/components/GuidedTourHost.test.tsx` (8 tests passed). Browser keyboard, remote and touch navigation remain open.

## P11.1 What's New checkpoint (2026-12-07)

Added `src/lib/changelog.test.ts` coverage for a profile that acknowledged v0.6.0 but skipped intervening releases: the currently installed `APP_VERSION` remains unseen until acknowledged for that profile, and acknowledging it does not mark another profile as seen. Final focused verification: `npx vitest run src/screens/Setup.test.tsx src/components/GuidedTourHost.test.tsx src/lib/onboardingLearning.test.ts src/lib/changelog.test.ts` (48 tests passed), plus `npm run typecheck`. Existing App startup code opens What's New for an upgrade when the active profile has not seen the installed version. Remaining acceptance: App-level startup/modal routing, actual skipped-release upgrades, and browser/native migration behavior remain untested.

P11.2 migration-priority audit (2026-12-07): `src/state/store.tsx` exposes one concrete native startup restoration state (`restored`, `storageNotice`) and preserves newer/unreadable source files without saving over them. Existing `src/screens/Persistence.test.tsx` covers waiting for restoration, newer-version notice/no-save, and recovered-file notice; `src/state/storePrivacy.test.tsx` covers setup-write recovery. The three suites plus current-profile What's New regression passed: `npx vitest run src/screens/Persistence.test.tsx src/state/storePrivacy.test.tsx src/lib/changelog.test.ts` (26 tests).

Startup ordering evidence: `src/main.tsx` waits for `initializePodcastStorage()` before rendering `<App />`; `src/state/store.tsx` withholds its children until `store.restored`, so `Shell` and its What's New effect mount after saved-source loading finishes. This means the modal does not race the initial source restore. The source-specific `storageNotice` can still be `newer-version` or `unreadable`; it is shown on Sources rather than through a global migration/recovery gate. No app-wide pending-migration/readiness signal exists to order other asynchronous migrations against release notes, so full migration-priority acceptance needs a defined blocking condition.

P11.2 implementation checkpoint: the upgrade notice is now recorded as pending in the active profile's existing What's New state before `kinora.version.v1` advances. A pending notice reopens on later startups even after the installed-version marker has advanced; `markWhatsNewSeen` clears that profile/version's pending entry when the existing Got It/Escape acknowledgement runs. The startup helper also preserves the old installed-version marker if the pending write fails, so a later launch can retry. Pending entries and explicit deferrals are profile-scoped. A new regression verifies a failed deferral write leaves the notice pending for retry (`npx vitest run src/lib/changelog.test.ts`, 11 tests passed). The visible “Remind me later” control remains blocked: antislop core/UI and accessibility guidance were loaded from Skill-Manager, but the repo-required Impeccable instructions are unavailable.

Focused verification: `npx vitest run src/lib/changelog.test.ts src/state/updater.test.tsx` (23 tests passed), then `npx vitest run src/screens/Setup.test.tsx src/components/GuidedTourHost.test.tsx src/lib/onboardingLearning.test.ts src/screens/HelpCentre.test.tsx src/lib/changelog.test.ts src/state/updater.test.tsx` (66 tests passed); `npm run typecheck` passed. The earlier persistence/startup ordering evidence still applies: podcast storage initialization precedes App render, and App shell waits for saved-source restore. Source-specific `storageNotice` remains on Sources; no app-wide migration readiness signal exists, so ordering other asynchronous migrations against release notes remains unverified.

P11.3 added route and action handoff checks in `src/screens/HelpCentre.test.tsx`: source guidance navigates to Sources, and version history / guided tours dispatch to their owning flows with the active profile. Focused verification: `npx vitest run src/screens/HelpCentre.test.tsx` (2 tests passed). Search/content registry coverage remains in `src/lib/onboardingLearning.test.ts`. Full keyboard, screen-reader, TV remote, and article-by-article destination review remains open.

P11.3 content checkpoint: the searchable navigation article now explains directional focus movement, Enter/Select activation, and Ctrl+B/Cmd+B sidebar collapse. `src/lib/onboardingLearning.test.ts` checks the guidance is returned for keyboard and remote searches; `src/screens/HelpCentre.test.tsx` confirms keyboard search displays those instructions. Focused verification: `npx vitest run src/lib/onboardingLearning.test.ts src/screens/HelpCentre.test.tsx` (13 tests passed). This does not verify physical remote/controller behavior or close the broader Help acceptance.

P10.10 existing evidence remains partial: `src/lib/onboardingLearning.test.ts` covers selected-area first-run steps and useful targets for all media interests; `src/components/GuidedTourHost.test.tsx` covers Getting Started, Live TV, Appearance, first-run TV/Podcasts, and a Setup checklist step. Restore and broader feature walkthroughs are not represented by registered tour flows. These source/test checks do not close the browser, assistive-technology, TV, or hardware acceptance in P10.11.

P10.9 implementation checkpoint: `GuidedTourProgress` accepts and profile-scopes `deferred`, but `GuidedTourHost` offers only Pause and End; skipped steps stay `in_progress`. A separate defer control is the next product change. The required `/home/millsy/.codex/skills/impeccable/SKILL.md` and `antislop-ui/SKILL.md` are absent from `/home/millsy/.codex/skills`, `/home/millsy/.agents/skills`, and the hidden/backup search; only the antislop core was found in the dated backup. Per the installed ECC UI workflow, the defer control is not being changed until those task skills are available. No production UI changes were made in this checkpoint.

## P09.5 persisted recovery checkpoint (2026-12-07)

The onboarding record reader accepted a saved `recovery_required` status but discarded its `recoveryIssue` and `recoveryResumeStatus`. A restarted failed-write recovery could therefore lose its Retry action. `src/lib/onboarding.ts` now validates and restores those fields and maps recovery persistence accurately; `src/lib/onboarding.test.ts` covers a paused checkpoint with a failed persistence write. The focused onboarding, Setup and store-privacy suites passed 40 tests, and TypeScript passed. Broader app restart, native shell, and interrupted-startup verification remain open; the canonical backlog records this as V14, while P09.5 and the production lifecycle remain partial.

## P11.1 What’s New acknowledgement checkpoint (2026-12-07)

`src/components/WhatsNewModal.tsx` previously acknowledged the release when dismissed by its close button, backdrop or Escape, and could acknowledge the selected historical release instead of the installed one. Dismissal now calls only `onClose`; only Got It records the installed `version` for the active profile. `src/state/updater.test.tsx` covers pending state after close and Escape and Got It while viewing v0.6.1. The updater and changelog suites passed 26 tests; TypeScript passed. Visible deferral, real upgrade routing, tour handoff and browser/native review remain open; P11.1 and 01N remain partial. Outgoing handoff is recorded in `KinoraTV-Goal-Workpacks/Handoffs/Visual.md` for Lead and QA.

## P09.5 profile deletion coverage (2026-12-07)

Profile deletion already removes scoped local-storage keys matching `kinora.*.<profileId>` before secure cleanup and restores those entries if cleanup fails. The existing `src/state/profiles.test.tsx` cascade regression now seeds the real `onboardingStorageKey(profileId)` and confirms it is removed; its 11-test suite and TypeScript pass. This verifies existing lifecycle behavior, not a new production implementation. Native profile deletion and rollback failure under real storage limits remain open; P09.5 remains partial. Outgoing handoff is recorded in `KinoraTV-Goal-Workpacks/Handoffs/Visual.md` for Lead.

## P09.5 / 01B production Setup checkpoint (2026-12-07)

V17 fixes restartSetup by reusing the existing complete onboarding reset helper, so factory reset no longer re-persists the previous profile's interests, completed steps, pending operations, unresolved requirements or legacy completion flag. The production Setup route now focuses the active step heading after transitions, including keyboard activation. The 390×844 Studio subtitle overlap was fixed by restoring the established positive spacing; a browser measurement confirms a 5px gap with no horizontal overflow. src/state/storePrivacy.test.tsx and src/screens/Setup.test.tsx cover the state changes. Setup/store privacy tests pass (33), TypeScript and the repository guard pass. Full native/device lifecycle acceptance remains partial; outgoing details are in KinoraTV-Goal-Workpacks/Handoffs/Visual.md V17.

## Original P01.2 registry reconciliation (2026-12-13)

Source inspected at `876f5d5bde28b38c547ba50f0ea0c5479e5bdafe` (v0.6.2). The earlier tables above refer to their own baselines and are retained as evidence, not current inventories. All 24 authority paths across the ten mapped families were verified in the pinned Git tree. This is register reconciliation, not a new production run or acceptance of the dispositions.

| Registry obligation | Current reconciliation |
| --- | --- |
| Frontend and routes | `src/App.tsx` has 45 literal route elements: 43 explicit non-development paths, Material Lab and the catch-all. The historical mount-map omitted the later `/live/whats-on` and `/live/now-next` declarations; no historical route string was removed. Both are in the current TV App Master Blueprint. Tracked source has 109 non-test TSX files under `src/components/` and 108 CSS files under `src/`; these are not mounted counts or a comparison of different census definitions. |
| Material adoption | The material role register retains 35 unique stable IDs. Treat its individual adoption and runtime labels at the recorded source SHA as historical. The material surface inventory enumerates declarations, not mounted role exposure or platform compositing. |
| Component adoption | The UI census, historical source-route map, component consistency audit and current Liquid Glass adoption report distinguish source import, opt-in integration and rendered/verified behavior. Later control families do not become runtime-verified by proximity to an earlier role. |
| Screen and interaction states | The state checklist keeps 779 requested items separate from 203 unique historically captured states. Neither count is a current acceptance total, and no historical screenshot is promoted to a current conditional state. |
| Visual and functional defects | Preserve the 16 visual remediation records and the separate defect register, review and scorecard. Keep IDs/dispositions in each original register. The independent 66 remain unavailable and unclassified; neither the local findings nor the 114 historical issues stand in for them. |
| Missing jobs | `candidateMissingInterfaces` in the UI census and `PROGRAMME-ROADMAP.md` list gaps and dependencies. A source stub or planned stage is not verification of implementation. |
| Integration, media and platform compatibility | The integration matrix, source/media/artwork compatibility and platform matrix continue to distinguish advertised, source-wired, browser-confirmed and actual native/provider outcomes. Validating paths does not validate adapters, codecs or hardware. |
| Architectural opportunities | The rendering architecture decision, roadmap and defect register keep design choices separate from hypotheses and regressions. No new maturity, rollout or sign-off is inferred. |
| Accessibility | All 13 IDs in the accessibility register are unique. Treat its observations and the focus architecture as scoped evidence, not a claim of native/physical accessibility or conformance. |
| Production verification | Use the state checklist, pinned native-smoke report and 275-row disposition at the revision each result names. Historical fixtures, current source and native reports are distinct; this addendum runs none of those suites and does not override their limits. |
