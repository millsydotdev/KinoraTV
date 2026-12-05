# Defect Register

The register contains corrected, partial, source-risk and open findings. `LOCAL-TV-REMOTE-HINT-OVERLAP` is corrected: the current `/news` TV-mode capture at 1440x900 shows the search row ending at y=843.61 and the remote hint starting at y=852. Stage 03B removes this item from `openFindings` and keeps its original defect history and limits. The register had 16 open findings before Stage 03C. Stage 03C adds 13 structured rows, for 29 total. The closeout adds one new shared-header finding, bringing the current open total to 30. `KUI-ART-001` is now confirmed from direct inspection of its original asset.

The local remediation log contains 25 corrected findings, three unverified source risks and four partial material findings. Stage 03B adds the Home mobile action wrap and offscreen card context menu corrections. Three material concerns remain source-level risks rather than confirmed visual defects: Broadcast Hub opacity, Media Context Menu opacity, and Audio Player Bar mixed opacity/blur. These require rendered compositing evidence before deciding on changes.

Confirmed functional findings: 0 in this limited visual/evidence pass. No exhaustive functional audit was completed, so this does not establish defect-free behavior. The original independent review's 66 finding files were unavailable; all 66 remain blocked and unclassified, with zero reconciled. The closeout opened all 62 PNGs from the current route manifest directly; 61 were usable for visual review. `tv-shows-episode-alias.png` is predominantly black and is rejected as invalid evidence. This is a route-image review, not exhaustive state, interaction, native, hardware or accessibility verification.

## Stage 02B material findings

KUI-MAT-001 through KUI-MAT-009 have implementation corrections recorded in `STAGE-02B-REPORT.md`; runtime evidence is limited to exercised Chromium routes and states. KUI-MAT-010 is partial because the generated inventory does not replace contextual review of every material declaration. No independent acceptance is claimed. Four registered roles remain prepared or unmounted: Assistant workspace, Control Centre, submenu and bottom sheet.

## Stage 01B independent findings

KUI-COL-001, 002, 003, 004 and 006 are corrected within the audited resolver, settings consumers and cinema aliases. KUI-COL-005 remains partial. The current guarded inventory has 7,471 declarations: 400 manually reviewed, 8 fixed exceptions and 7,063 explicitly unverified consumers. Stage 01B historical counts remain in its own report. These dispositions are implementation records only; independent acceptance remains pending.

## Stage 03 geometry findings

KUI-GEO-001 through KUI-GEO-010 now use the original meanings supplied by the independent reviewer. Stage 03's displaced observations have new IDs KUI-GEO-011 through KUI-GEO-017. See `STAGE-03-REPORT.md` and the consolidated `geometryFindings` array in `DEFECT-REGISTER.json`. The shared geometry, type and motion preferences exist, but implementation does not close remaining runtime, focus, nested-surface, compositing or hardware evidence.

## Stage 03B correction

Stage 03 was not accepted. The Stage 03B report and coverage register record the current product appearance, screenshots, defects and limits. The original independent 66 finding files remain unavailable and unclassified. Source inventories are not counted as rendered defects or as proof of runtime integration.

## Stage 03C audit update

The Stage 03C report records the 62-route production-preview capture set and implementation evidence. The closeout report records direct review of the route images, invalid evidence, the newly confirmed shared-header title collapse, and the contaminated Harbour Lights original asset. The 13 Stage 03C additions bring the open total to 29; the closeout adds one header row, for 30. The Home screenshot was recaptured by SPA navigation after an earlier route mismatch. The original 66 findings remain unreconciled. No independent acceptance is claimed.

## Stage 04A update

The Stage 04A report records a local correction to shared header sizing and the Spatial Glass header surface. `KUI-HDR-001` remains open because full route, keyboard/focus, mobile/TV and reviewer acceptance are incomplete. The existing open total remains 30. Twenty-two source-reported observations are preserved separately in the JSON `stage04aSourceObservations` array with owning-stage assignments; they await source trace and runtime reproduction and are not asserted as runtime defects. The original historical 66 remain unavailable, with zero reconciled. See `STAGE-04A-REPORT.md` for evidence and limitations.

## Package 02 update

The owner rejected the prior TV Guide composition. Package 02 records the production redesign and rendered comparison in `PACKAGE-02-REPORT.md`: duplicate page tabs removed, guide rows consolidated, the local-day navigator and timeline aligned, viewport resize anchoring corrected, and scheduled time separated from actual playback state. The prior open count of 30 and the 22 source observations remain unchanged; the original historical 66 remain unavailable. Package work is implementation evidence only. Native playback, broad assistive-input coverage and independent visual review remain open.
