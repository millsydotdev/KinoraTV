# Stage 00B report

**Status: engineering baseline conditionally accepted; exhaustive visual audit remains open.** The independent reviewer verified the published branch, commit, file count and CI run. No independent visual acceptance has been claimed.

## Repository and publication

Initial branch was `codex/audit-10-10`; initial local HEAD and `origin/v0.6.2` were `8db6463d629bb1daf848bfcc224dad1395dba773`. Existing product work across UI, Rust, Android, tests, CI and docs was preserved for review. Consolidation commit `51e2fcccb628e858b625ed48e64913a2c7d8b526` was pushed normally to `origin/v0.6.2`; report-only commit `039a6a7e6d5e994a629252f95793bb2ccca7fc41` followed. Direct `git ls-remote`, fetched `origin/v0.6.2`, local HEAD and local branch `v0.6.2` matched at `039a6a7e6d5e994a629252f95793bb2ccca7fc41` (0 ahead/behind) before this final ledger refresh. Application version remains 0.6.2.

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

The final archive is `.local/stage00b/Kinora-v0.6.2-Stage-00B-Complete-UI-Baseline.zip` with an adjacent `.sha256` file. It is excluded from Git because of size. The previous Stage 00 archive under `.local/stage00/` is superseded. `.local/evidence/Kinora_COMPLETE_UI_Evidence.zip` was not included or altered because its README identifies real-user data. Historical gallery images are in the archive's separate `historical-comparison/` directory.

After consolidation commit `51e2fcc`, the post-commit production build index, JavaScript and CSS hashes matched the latest capture manifest. The archive SHA-256 is recorded in its adjacent sidecar. Remote equality was confirmed directly at `039a6a7` after the report-only push. The engineering baseline is conditionally accepted; the exhaustive visual audit and its remaining limitations are still open.
