# Stage 00B report

**Status: consolidation and evidence prepared; Stage 00 remains open for independent review.** No redesign work or Stage 01 implementation was started.

## Repository and publication

Initial branch was `codex/audit-10-10`; initial local HEAD and `origin/v0.6.2` were `8db6463d629bb1daf848bfcc224dad1395dba773`. Existing product work across UI, Rust, Android, tests, CI and docs was preserved for review. Publication SHA and equality verification will be appended after the commit and remote check. Application version remains 0.6.2.

## Evidence and audit

The local archive contains 271 Chromium screenshot files, 72 historical comparison images, 4 older native supplemental images (347 PNG paths, 339 unique hashes), 203 state records, 221 accessibility-tree snapshots, 74 computed-style records and 779 requested-surface checklist items. It includes an offline gallery and contact sheets. Capture details and per-item status are in the archive manifest and `UI-STATE-CHECKLIST.json`.

The captures use fictional sample data in Chromium Vite production preview. The capture predates the source commit; after publication a rebuilt frontend index hash matched the latest capture build hash. This verifies frontend build equivalence, not that screenshots were taken after commit. No genuine stream was played. The 72 gallery images and four native images are historical only.

Coverage includes seven theme modes; nine curated accents in Dark/Light; three custom accents in both; three density modes; Compact/Wide layouts; TV mode; representative mobile, tablet, desktop and TV viewports; forced colors, increased contrast and reduced motion emulation. This is representative rather than exhaustive.

The local visual remediation record has 17 corrected findings and one confirmed open issue: TV-mode remote hint overlap on `/news` at 1440x900. Three source-level glass-opacity concerns remain unverified. Confirmed functional findings: zero in this limited audit, not an exhaustive result. Four candidate missing-interface areas are recorded in the inventory; missing capability counts remain unknown.

The original independent audit's 66 findings were not available, so they remain unclassified. The supplied capture specification was truncated; no requirements beyond the available text are inferred.

## Verification

`bash scripts/ci-local.sh` passed: typecheck, frontend tests (including three timezone runs), Rust formatting/clippy/tests including loopback fixtures, repository guard, audit checks and third-party notices. A separate `npm run build` passed and its rebuilt index hash matched the latest captured frontend index hash. Direct `npm audit --json` found zero vulnerabilities. The `npm run ci` wrapper itself hit this machine's user-level npm allow-scripts policy; user config was preserved.

The baseline GitHub run failed Linux packaging because `libpulse-simple` development files were absent; CI now installs `libpulse-dev`. macOS x64 packaging failed at `hdiutil create` with `Resource busy`; no local reproducer or evidence-supported correction was available. The macOS issue remains external/unresolved. Doctor, version and changelog checks passed. Android validation was not rerun in this pass; native Tauri smoke was not recaptured.

## Native smoke

Native Tauri WebKitGTK smoke passed all four isolated phases: fresh 15/15, playback 18/18, formats 18/18, recovery 6/6 (57 checks). This verifies selected playback and recovery paths in the native shell but does not provide current-build native screenshots or visual parity coverage. The app profile, cache and config were isolated under `/tmp/kinora-stage00b-smoke/env-00B/`. Android emulator and companion-app runtime were not run. See [native smoke and Android build results](NATIVE-SMOKE-RESULTS.md).

## Archive and exclusions

The archive is `.local/stage00b/Kinora-v0.6.2-Stage-00B-Complete-UI-Baseline.zip` with an adjacent `.sha256` file. It is excluded from Git because of size. `.local/evidence/Kinora_COMPLETE_UI_Evidence.zip` was not included or altered because its README identifies real-user data. Historical gallery images are in the archive's separate `historical-comparison/` directory.

The exact final commit, remote SHA, archive checksum, post-commit build hash and working-tree status are recorded in the completion addendum after publication.
