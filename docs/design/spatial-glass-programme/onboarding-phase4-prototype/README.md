# Kinora onboarding prototype

**Current owner disposition (2026-12-05): NOT APPROVED.** This is the historical Phase 4 prototype retained for review. The owner has restored the cinematic living-room welcome and Spatial Configuration Studio direction. Preserve Phase 4 behavior as evidence while the isolated prototype is revised. Do not integrate this version into production.

Phase 4 is an interactive, isolated historical review build for Stage 06B. It exercises the earlier Adaptive Hybrid direction from the [Phase 3 gallery](../ONBOARDING-PHASE-3-GALLERY.md) with live React controls and branch-aware navigation. Its earlier interaction checks do not establish visual acceptance. It is not part of the production route.

## Open the prototype

The review server is available at <http://localhost:4182/> while this Codex session is active. The browser preview is kept open for owner review.

To run it locally from this folder:

```sh
npm install
npm run dev
```

## Isolation and safety

- Drafts use only `sessionStorage` under `kinora.onboardingPrototype.v1`. There is no `localStorage` or production store access.
- No Rust command, provider, network request, filesystem picker, media scan, device discovery, playback, credential prompt, or backup file access is used.
- Connection previews accept reserved `.example` hosts only, and reject user information, query strings, and fragments.
- Every success, failure, profile, location, address, import, restore preview, and service connection is a development fixture. The interface identifies those states.
- The prototype imports the current Kinora global tokens, shared design system controls, and Tabler icon package. It does not change the global palette or production configuration.

## Included journeys

Welcome, Easy Setup with conditional multi-select branches, Advanced Setup workspace, source location selection, playlist and optional guide preview, radio and podcast feeds, OPDS/books, media-server preview, profiles and Kids Mode preview, integration scope and recovery, capability truth, accessibility preferences, read-only restore, sample content, skip, back, mode switching, Save and leave, resume, review, and completion.

## Verification

Run the local checks from this folder:

```sh
npm test
npm run build
npm run test:sites
```

Interactive responsive and keyboard results are recorded in [design-qa.md](design-qa.md). The browser screenshots were reviewed in the Codex session; original design evidence remains in Phase 3 and its optimized review previews are linked from the gallery.

## Owner decisions before production work

1. Confirm the first-run entry timing and whether Restore belongs on the welcome screen.
2. Settle which optional account and provider connections are in scope after verifying implementation status and permission boundaries.
3. Define actual folder picker, scan, import, and partial-failure confirmation behavior with the owning services.
4. Decide backup merge or replace semantics and conflict recovery before enabling Apply.
5. Confirm household profile and parental-control setup details, including PIN creation and recovery.
6. Validate hardware capability evidence and remote/gamepad behavior on supported native devices.
7. Approve the final responsive visual direction before production integration.

## Production readiness

The interaction model remains useful as research and evidence. The owner did not approve this visual direction. Production onboarding remains unapproved until the restored visual direction, existing service boundaries, native permission and picker contracts, backup behavior, platform capability verification, localization, and screen-reader behavior are reviewed.
