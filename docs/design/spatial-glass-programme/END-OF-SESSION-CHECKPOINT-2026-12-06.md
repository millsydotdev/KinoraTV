# Kinora v0.6.2 end-of-session checkpoint

**Purpose:** preserve the unfinished Phase 01 work for owner review. This is a development checkpoint, not a release, visual acceptance, or Phase 01 completion.

## Repository state

- Repository: `/home/millsy/dev/TVMovie` (`/mnt/storage/TVMovie` resolves to this checkout).
- Branch: `v0.6.2`.
- Application version: `0.6.2`.
- Starting and verified remote commit: `49b4e35152a1f213fb9aecbaa59fbc08566ec5aa`.
- Implementation checkpoint: `fccfc1c` (`feat: checkpoint Phase 01 onboarding lifecycle and credential recovery`). It records 56 files, including production work, implementation tests, references and screenshot evidence.
- This handover and the updated Phase 01 ledger are a separate documentation checkpoint. The adjacent external manifest records the final local tip, remote tip and exact commit IDs.
- No commit was made on `main` or `staging`; the application version was not changed.
- The separate `codex/onboarding-restoration` worktree is 15 commits behind this branch. It has one uncommitted line-ending-only change in `src/screens/HomeRedesignLayout.test.tsx`; that worktree was left untouched and its patch is in the external assets archive.
- The local stash `stash@{0}` was retained. A stale registration for `/tmp/kinora-onboarding-publish` points to a missing directory; its recorded commit `48872231639eabd02b22b13d8ba24cb7f2f48c4c` still exists and is included in the Git bundle.

## Implementation checkpoint

- Welcome and Spatial Configuration Studio now use the selected room composition and retained reference geometry work. Television Welcome has its own action layout. Original and current captures are preserved in the [Phase 01 evidence gallery](onboarding-phase01-evidence/README.md) and [Phase 4 comparison gallery](onboarding-phase4-prototype/review-evidence/README.md).
- Setup surfaces use the fixed Kinora red brand token, and the shared `Kinora TV` wordmark keeps its TV element red. This does not change a user's saved theme accent. The Studio includes Save and leave, which pauses the current checkpoint.
- `src/lib/onboarding.ts` records version 2 setup state by profile, including path, step, interests, completion, pending work and recovery fields. Existing configured installations are retained. Routing waits for restored state before deciding whether to offer setup.
- Sample content is explicit and separate from personal watch history. Its isolation still needs a full feature-by-feature audit.
- Trakt access and refresh credentials are persisted through the Rust metadata vault, encrypted at rest and scoped by profile. The UI keeps browser-only credentials in memory, reports persistence state, and cleans up credentials on disconnect/profile deletion. Rust command registration and capability grants were updated. This is not live OAuth validation.
- What's New and release-note handling remains version-oriented. Feature-level unseen tracking, profile acknowledgement, guided tours and Help Centre remain incomplete or missing. Other media-family setup and the full new/returning/upgrading/new-device journeys remain incomplete.
- The current production route remains a mock-style setup experience in several areas. Existing provider adapters are reused where implemented; the screens do not claim successful operations without a real result.

The detailed requirement status, failures, tests and acceptance limits remain in the [Phase 01 ledger](ONBOARDING-PHASE-01-LEDGER.md). All 01A–01Q groups remain unaccepted.

## Verification and publication

- `npm run test:gate`: passed. This covered the repository guard, Markdown, version/changelog, TypeScript, the full frontend suite (203 files, 1,555 tests), London/New York/Auckland time-zone checks, Rust formatting, Clippy and standard Rust tests (305 passed, 1 ignored).
- `npm run ci`: did not pass. Its `cargo test --features loopback-fixtures` step fails `artwork::tests::artwork_failure_diagnostics_are_typed_and_do_not_include_source_urls`: with loopback fixtures, the request is allowed to loopback and returns `ProviderUnreachable`, while the unchanged test expects `BlockedAddress`. The test and the relevant `artwork.rs` and `fetch.rs` implementations were not changed in this checkpoint. GitHub CI runs `scripts/ci-local.sh`, so no push was made.
- `npm audit`: 0 vulnerabilities. `cargo audit`: passed with one allowed unmaintained `chrono` advisory warning, `RUSTSEC-2026-0543`. `cargo deny` and third-party notices passed.
- `npm run tauri:build -- --no-bundle`: passed and created a local release executable. Vite reports that the main JavaScript chunk exceeds 500 KB. No package was signed or released.
- The commit hook passed repository guard, Markdown, TypeScript, 134 related test files (1,012 tests) and Rust formatting.
- Native runtime smoke, live provider authorization, source-owner credentials, physical TV, remote/touch input and assistive-technology behavior were not verified. Browser-emulated screenshots are not device acceptance.
- Remote publication was withheld. The local branch is preserved in commits and backups; the remote branch remains at the starting SHA. No release/tag was pushed.

## References and design decisions

- Approved Welcome: `onboarding-phase4-prototype/review-evidence/approved-welcome-reference.webp`.
- Studio: `onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp`.
- Television: `onboarding-phase4-prototype/review-evidence/references/television-welcome.webp`.
- Earlier Phase 2 and Phase 3 ideas, generated screens and SVGs remain under `onboarding-concepts/` and `onboarding-phase3/`.
- The original 98 full-resolution Phase 3 PNGs remain outside Git at `/home/millsy/dev/TVMovie-onboarding-originals-2026-12-05/phase3/screens/`; a copy is in the external assets archive.
- Current production captures are in `onboarding-phase01-evidence/`. Historical and red-brand captures are both retained; none are approved.
- The user-provided onboarding prompt, current checkpoint request, `.local/reports/`, and `.local/images/` are included in the external assets archive with source paths recorded in its manifest.

## Recovery files

The verified backup set is stored at:

`/mnt/storage/Kinora-checkpoints/20261206T060039Z-v0.6.2-phase01/`

- `source-v0.6.2.tar.zst`: exact tracked source at the local checkpoint tip, including the in-repository onboarding assets and visual evidence.
- `git-all-refs.bundle`: repository history and refs, including the development branch, stash ref, other local branches and the stale detached-worktree commit named above.
- `assets-and-evidence.tar.zst`: original full-resolution references, local technical reports and design images, user-supplied review attachments, and the preserved side-worktree patch.
- `MANIFEST.md` and `SHA256SUMS.txt`: included paths, source provenance, file sizes, exclusions and SHA-256 values.

Verify the source archive with `zstd -t source-v0.6.2.tar.zst`, verify history with `git bundle verify git-all-refs.bundle`, and check file hashes with `sha256sum -c SHA256SUMS.txt`. To recover the Git branch, clone the bundle with `git clone -b v0.6.2 git-all-refs.bundle Kinora-recovery`. The archive deliberately excludes `.env`, credentials, user media, build output, dependency directories and caches. The broad ignored `.local/evidence/` collection (664 MB) was not copied because it includes items labelled `REAL-USER` and may contain private media; the onboarding-specific evidence and original reference screens are preserved in Git and the assets archive.

## Resume tomorrow

Start on `v0.6.2` and read this document, `ONBOARDING-PHASE-01-LEDGER.md`, `ONBOARDING-RESTORATION-HANDOVER.md`, and the Phase 01 evidence gallery. The first blocker to resolve is the existing loopback-fixtures artwork test, because the full CI workflow will fail on it. Then let the owner review the saved red-brand screenshots and decide whether to preserve or refine the direction. Do not infer visual acceptance from passing code checks. Continue only within Phase 01 after the owner chooses the next direction; do not start Phase 02.

## Recovery follow-up (2026-12-06)

This follow-up supersedes the stale publication and test status above, which accurately describe the earlier checkpoint only. The artwork diagnostic test was corrected, credential migrations now fail safely without deleting their source data, and onboarding storage failures are recoverable. Full `NPM_CONFIG_USERCONFIG=/dev/null npm run ci` passed: 203 frontend files / 1,563 tests, timezone checks, standard Rust tests (302 passed, 1 ignored), and loopback-fixtures Rust tests (295 passed, 8 expected ignores). npm audit found no vulnerabilities; cargo audit reported the repository's allowed unmaintained-chrono advisory; cargo deny passed.

The palette has been restored to the selected theme accent. The owner has confirmed that current onboarding screens still do not match the mock; visual fidelity is explicitly unfinished. Recovery implementation `b114baa` and its ledger/handover update `98f3c97` were committed and pushed using the normal hooks. Local `HEAD` and independently fetched `origin/v0.6.2` both resolve to `98f3c97e2691a383915ac1da543413d3bf839d2d`. No Phase 01 requirement is accepted by these tests. The existing recovery archives passed SHA-256, zstd and Git bundle verification.

## Visual resumption update (2026-12-06)

This update supersedes the prior paragraph's `98f3c97` branch tip; it is retained as the earlier recovery checkpoint record. The later published documentation commit `fb60476f437a9224a2a641b98ac0d3893746e800` was the pre-visual-change tip on both local `v0.6.2` and independently fetched `origin/v0.6.2`. Visual restoration, mobile spacing and screenshot evidence are in `030a12a`; the full normal pre-push gate passed and published both visual commits through `1b31d6e` on `v0.6.2`. Application version and branch are unchanged.

- The user's two supplied Welcome references are separate modes and are kept separate: a warm room for desktop and a cool astronaut scene for TV. Current 1920×1080 TV capture is pixel-identical to the supplied TV image. The room render differs by 3,402 of 2,073,600 pixels (0.164%), with matching layout, palette, text and control positions on visual review.
- A new Studio comparison at 1487×1058 records the remaining small differences: extra Save and leave navigation, plural Media libraries label, and lower glow on the selected Easy Setup path. At 1440×900 the center workspace scrolls internally and the page remains within the viewport.
- The mobile TV card description no longer overlaps its right-arrow control after reserving right padding. Fresh room/TV mobile renders are recorded at 390×844.
- Current captures and comparison: `docs/design/spatial-glass-programme/onboarding-phase01-evidence/README.md`. Source changes are limited to `src/screens/Setup.css` and `src/styles/global.css`; ledger and handover report the detailed 01A–01Q status and known gaps.
- Full product and responsive acceptance remains open. Tablet, 4K, native shell, physical TV, remote/touch behavior, accessibility technology, live provider authorization and real restoration were not verified in this visual pass.

## Music onboarding continuation (2026-12-06)

The selected Music setup step now opens `/music?onboarding=music`; Music shows a return link to the paused setup step. Copy accurately describes the existing profile-scoped My Sources catalogue reference and says explicitly that this does not establish connectivity or playback. Returning to setup remains an explicit action; the user manually confirms the step. The setup state remains profile-scoped and no new provider integration was added.

- Focused tests: `npx vitest run src/screens/Setup.test.tsx src/screens/MediaCategoryScreens.test.tsx` passed (2 files, 32 tests); `npm run typecheck` passed before documentation updates.
- Browser flow was exercised using an isolated synthetic Playwright context. Captures at 1440×900 and 375×812 are indexed in `onboarding-phase01-evidence/README.md`; at 375 px, document width remained 375 px and the return link was present.
- Browser preview logged a blocked cross-origin Musopen logo image request. No application exception or warning was observed. Native source operations, actual connectivity/playback, screen reader, remote and profile-switch behavior remain unverified.
- Phase 01 remains active. See the 01E row in `ONBOARDING-PHASE-01-LEDGER.md` for the remaining supported source journeys and verification gaps.
- The repository `npm run test:gate` passed: repo guard, version/changelog, typecheck, performance checks, 210 frontend files / 1,607 tests, London/New York/Auckland timezone checks, and Rust tests (302 passed, 1 ignored). Native smoke was skipped because its fixture runtime was offline. `npm audit --audit-level=moderate` reported 0 vulnerabilities. The printed release-verifier failures were expected negative-fixture assertions within the passing suite.
- Before checkpointing, local `HEAD` and independently queried `origin/v0.6.2` were both `630f1e54bea245966b74aa120483c34b4ac75847`; no remote movement was observed.

## Radio onboarding continuation (2026-12-06)

Radio now opens from the selected Easy Setup step at `/radio?onboarding=radio`; the existing station directory shows a direct return link to `/setup`. The setup copy makes clear that browsing or attempting playback does not verify that a station works, and the user returns to confirm manually. The Radio feature itself was not redesigned.

Custom radio URLs were previously included in persisted recent-station records. They now remain available in session memory but are excluded from `kinora.recently_played_stations.v1`; legacy custom-radio records are filtered when history is loaded, after which the persistence effect writes the cleaned list. Tests cover both new playback and legacy cleanup. The existing audio queue still persists podcast enclosure `streamUrl` values to profile-scoped localStorage; signed or credential-bearing enclosure handling needs a separate storage-policy decision and remains open under 01H.

The browser flow used a new isolated Playwright context. It returned to the same Radio setup step; desktop and 375×812 evidence is indexed in the gallery. At 375 px, document width matched the viewport and no console errors were reported. No actual radio stream or native guarded playback was exercised.

Focused workflow, screen, and media-library tests passed (48 tests), and TypeScript passed. `npm run test:gate` passed with 210 frontend files / 1,610 tests, 23 timezone tests each in London, New York and Auckland, 302 Rust tests plus one ignored, and three updater-verifier tests; native smoke was skipped because the isolated fixture runtime was offline. `npm audit --audit-level=low` found zero vulnerabilities; `cargo audit` reported only the previously allowed unmaintained `chrono` advisory (`RUSTSEC-2026-0543`), and `cargo deny` passed. The work remains Phase 01 and app version 0.6.2.
