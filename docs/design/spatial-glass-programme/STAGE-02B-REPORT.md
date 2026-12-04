# Stage 02B Spatial Glass corrections

## Scope and disposition

Starting point: `c6754307b649f536343496d7dcab4ca38ac96ffb` on `v0.6.2`. Application version remains `0.6.2`. This work does not start Stage 03, merge to `main`, or publish a release. Independent acceptance remains pending.

The resolver now produces a requested and effective record for all 34 registered material roles. It preserves global, role and surface requests, inheritance, constraints and backdrop capability. CSS consumes resolver-generated effective tokens. Surface opacity limits replace the old universal 68% clamp. Solid and accessibility fallbacks force opacity and remove backdrop sampling. Balanced blur is capped at 12px; Full at 32px. Matte and High Contrast enforce Solid; OLED and Performance enforce Lightweight.

The shared `.material-surface` composition owns material fill, border, shadow, highlight and reflection. It emits `backdrop-filter: none` when sampling is unsupported or ineffective. The Settings editor uses the resolver to show requested/effective opacity and blur, inheritance, constraints, active tier and capability status. Its previews include actual shared Buttons over bright, dark and detailed sample scenes.

Production mounts now cover 30 of 34 registered roles. The inventory records source path, selector and implementation status. Four roles remain future or unmounted: Assistant workspace, Control Centre, submenu and bottom sheet. The header's immersive overlay remains a documented contextual exception, except where Solid or an accessibility fallback requires an opaque fill.

## KUI-MAT findings

| Finding | Root cause | Correction | Verification | Disposition |
|---|---|---|---|---|
| KUI-MAT-001 | Per-surface CSS was derived from original requests, so Solid could be bypassed. | Central per-surface resolution applies preset, global, role, override, tier and environment constraints in order. | Resolver tests plus production computed-style check: mounted Solid surfaces opaque with `backdrop-filter: none`. | Corrected; native WebViews remain unverified. |
| KUI-MAT-002 | A universal 68% CSS floor silently ignored much of the slider range. | Added per-surface legibility limits and separate requested/effective values. | Resolver tests assert distinct limits; production CSS uses effective surface tokens. | Corrected in code; broad alpha-composited contrast matrix remains incomplete. |
| KUI-MAT-003 | Component CSS repeated material formulas and some shadows omitted reflection. | Shared material composition now owns these properties; duplicate formulas were removed from major existing surfaces. | Chromium computed styles show active shadow and reflection, plus `none` filtering for Dense surfaces. | Partial; every fixed declaration has not been individually reviewed. |
| KUI-MAT-004 | Collapsed and responsive active navigation used accent fills that bypassed its surface override. | Active root navigation now uses its resolved tint and opacity in expanded, collapsed and tablet styles. | CSS cascade reviewed; normal and Solid styles captured in Chromium. | Corrected for root selections; nested navigation and every remote/mobile focus state remain unverified. |
| KUI-MAT-005 | The central recovery card had a fixed 92% background and no registry id. | Central recovery card and inline fallback notice use the recovery material role; stage backdrop remains environmental. | Production route computed style and existing recovery component tests. | Corrected in code; all recovery phases were not individually captured. |
| KUI-MAT-006 | Registry called a role integrated when only a partial or unrelated consumer existed. | Role register now distinguishes verified, unverified, partial, future, contextual and awaiting-migration entries, with source path and selector. | Generated register and source mount scan. | Corrected as an inventory model; complete route-family visual audit remains open. |
| KUI-MAT-007 | Settings displayed `Math.max(68, requested)` rather than actual effective values. | Editor reads the selected surface record from the resolver and displays constraints and capabilities. | Typecheck and Chromium computed values for Settings, header, search and sidebar. | Corrected for current record and environment; full assistive-technology review remains open. |
| KUI-MAT-008 | Full and Balanced used similar filters; zero blur still requested a backdrop filter. | Full/Balanced blur caps differ, per-surface filters resolve to `none` when sampling is unnecessary, and Solid/Lightweight disable sampling. | Resolver tests and computed CSS under Balanced, Solid and forced-colors emulation. | Corrected in Chromium; native performance is unmeasured. |
| KUI-MAT-009 | Preview cards showed only role labels. | Preview now includes the selected material with shared Play and Details Buttons across three sample scenes. | Production Settings route capture. | Corrected for representative preview; all eleven presets and every role were not captured. |
| KUI-MAT-010 | Material declaration inventory conflated candidate declarations with mounted integrations. | Inventory generation maps declarations and roles to real consumers, and labels automatic candidates as unreviewed. | Generator run and repository guard. | Partial; thousands of declarations still need contextual manual review. |

## Surface status

Fully integrated and runtime-verified in Chromium: Sidebar, header, global search and Settings material surfaces. Integrated but not individually runtime-verified: content cards, home controls, TV Guide toolbar and information, channel drawer, video dock, playback controls, Broadcast Hub and Mini Guide, Player Control Hub and device area, recovery, audio bar and expanded audio metadata, menus, context menu, popovers, dialogs, notifications, tasks, microphone HUD and command dialog. Partially integrated: media cards (caption material only), player information badges, expanded audio metadata and Guide information. Prepared for future use: Assistant workspace, Control Centre, submenu and bottom sheet.

The shared design-system Button, Card, DropdownSelect, Modal and Tooltip primitives were integrated or wired to the shared material composition. Their existing interaction contracts remain in place. Legacy glass aliases remain for inexpensive interactive fills and non-material surfaces.

## Verification and evidence

Local focused resolver tests pass (11 tests). TypeScript typecheck and production build pass. The production Chromium check confirmed a valid shadow and reflection, Dense Settings with no backdrop filter, Solid opacity for all 13 mounted material elements on the Appearance route, and forced-colors emulation with the root in Solid and filters disabled. Full frontend, Rust, guard, color, version, and CI results are recorded in the completion section after the final run.

No comparative CPU/GPU, memory, frame-time, dropped-frame or native WebKitGTK measurements were available. No playback or audio stream was started; continuity is protected by limiting edits to presentation layers, but active-playback continuity was not demonstrated. WebView2, macOS WebKit, Android WebView, 4K and television hardware were not available for native verification.

The review archive is outside Git at `.local/stage02b-20261204/Kinora-v0.6.2-Stage-02B-Spatial-Glass-Corrections-Review.zip`. It contains current-build captures and machine-readable style samples only for the routes and states actually exercised. The adjacent `.sha256` file records its checksum. It is not exhaustive reviewer acceptance evidence.

## Final verification record

Implementation commit: `ae02c72` (`fix(appearance): enforce resolved spatial material roles`). Version remains `0.6.2`.

- `npm run test:gate` passed: repository guard, Markdown lint, version/changelog checks, TypeScript, five performance budget tests, 190 Vitest files / 1,474 tests, timezone invariance in Europe/London, America/New_York and Pacific/Auckland, cargo fmt, clippy, and Rust tests (296 passed, 1 ignored, plus three binary tests). The gate skipped native build steps because its optional prerequisites were unavailable.
- The gate ran before the final CSS fallback token addition. After that addition, `npm run guard` passed for 1,005 files; `npm run check:colors` passed with 7,381 records and 8,015 explicitly unverified; `npm run version:check` confirmed 0.6.2; production build and focused resolver tests passed. The final commit hook passed Markdown lint, TypeScript and 479 related tests across 75 files.
- Isolated native WebKitGTK smoke against synthetic local fixtures passed 15/15 checks. The app and fixture processes were stopped; the owner's data hash was unchanged.
- Production Chromium checks captured Balanced, Solid and forced-colors computed styles. Solid made all 13 material elements on the Appearance route opaque and disabled backdrop filtering. Dense Settings used no backdrop filter. Shadow and reflection were present. Sidebar opacity requests of 35%, 56%, 75% and 100% resolved to 42%, 56%, 75% and 100% respectively.
- GitHub CI run [47392654619](https://github.com/millsydotdev/KinoraTV/actions/runs/47392654619) passed for pushed review commit `a8b04717c6c8e50e5649fe913bf00e9ccfc5d994` at 18:19 UTC on 2026-12-04. This included secret scanning, full application quality/security validation, Docker environment validation, Kinora Remote and KinoraTV Android checks, and native package builds for Windows x64, macOS x64/arm64 and Linux. The companion Docker workflow [47392654643](https://github.com/millsydotdev/KinoraTV/actions/runs/47392654643) also passed; image publishing was disabled for this non-main branch. The earlier baseline CI run `47378513134` also passed after rerunning its initially cancelled macOS arm64 job.

The archive includes the representative Chromium screenshots, computed-style JSON, gallery, this report and verification summary. The full test output and the exhaustive route family are not included; the pass counts and material limitations above are the record for this run.
