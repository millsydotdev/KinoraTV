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

Hosted CI status: pending push of the Stage 03B commits.

Implementation commits: pending.

Final remote SHA: pending.

Evidence archive and SHA-256: pending.

No Stage 03B independent acceptance is claimed. Stage 04 remains not started.
