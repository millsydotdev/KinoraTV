# Stage 03B Verification Results

Date: 2026-12-04

Branch: `v0.6.2`

Application version: `0.6.2`

Source baseline: `a8b7985a628a1c5e8f94e0172deaddc9576f3d31`

## Local verification

| Check | Result | Evidence and limits |
|---|---|---|
| `npm run test:gate` | Pass | Repository guard, version/changelog checks, typecheck, 1,487 frontend tests, 22 timezone tests in each of London, New York and Auckland, 296 Rust tests with 1 ignored, 3 updater verifier tests, Rust formatting and clippy. Native smoke was skipped because the isolated debug binary or fixture server on port 18765 was offline. |
| `npm run doctor` | Pass | Required Node/npm dependencies and available local Rust, Tauri, Docker Compose and WebKitGTK tooling reported ready. The command is read-only. |
| `npm run build` | Pass with warning | Production bundle generated. The main JavaScript chunk is approximately 1,645.25 kB, above Vite's 500 kB advisory threshold. This is not a hardware performance measurement. |
| Baseline production build | Pass with warning | Detached worktree at the starting commit built to compare the same routes and fictional sample library; its main bundle was approximately 1,644.42 kB. The matched captures use 1440x900. |
| `npm run check:colors` | Pass | 7,471 records covered; 400 manually reviewed, 8 confirmed exceptions, and 7,063 explicitly unverified. New entries were not auto-reviewed. |
| `node scripts/geometry-inventory.mjs --check` | Pass | 10,330 declarations match the generated census. This is a source inventory, not runtime visual verification. |
| `npm audit --omit=dev` | Pass | 0 production dependency vulnerabilities reported. No dependencies changed in this work. |
| Context menu test | Pass | `src/components/design-system/ContextMenu.test.tsx`: body portal and viewport clamping assertion. |
| Production preview visual capture | Partial pass | Matched 1440x900 before-and-after route screenshots for all 35 screen-file families; both contact sheets triaged; eight families also have focused normal-size review. Interaction-state and hardware limits are listed in `STAGE-03B-COVERAGE.md`. |
| Active playback appearance continuity | Not verified | No deterministic local video or audio fixture was played while applying an appearance. |
| Native visual smoke | Not verified | Isolated native smoke skipped as described above. |

The release verifier negative-fixture tests print expected failure messages while asserting rejection cases. Their parent Vitest suite passed.

## Hosted verification and publication

Implementation commit: `2351ef08dffecc8b264cec9e2be222a4116ec732`.

CI run `47433462524` completed with 8 of 9 jobs passing. Application Quality Gate & Security Audit, Docker Environment & Security Validation, Kinora Remote Android validation, Secret & Credential Scanning, KinoraTV Android validation, Windows native release build, macOS arm64 native release build, and Linux package compilation passed. The macOS x64 job compiled the release binary, then failed while bundling its DMG because `hdiutil` could not eject a temporary disk image (`Resource busy`). This is a hosted packaging failure after compilation; it has not been retried.

Docker workflow `47433462613` passed its image builds and validation. GHCR login and publishing were skipped on `v0.6.2`; no images were published.

Source remote SHA: `2351ef08dffecc8b264cec9e2be222a4116ec732` on `origin/v0.6.2`.

Evidence archive: `.local/stage03b-20261204/Kinora-v0.6.2-Stage-03B-Visual-Recovery-Review.zip`. Its SHA-256 is in the adjacent `.zip.sha256` sidecar; the archive also contains SHA-256 entries for all 131 included files.

No Stage 03B independent acceptance is claimed. Stage 04 remains not started.
