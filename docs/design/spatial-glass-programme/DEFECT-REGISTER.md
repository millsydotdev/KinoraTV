# Defect Register

One confirmed open visual finding is recorded: `LOCAL-TV-REMOTE-HINT-OVERLAP`, a TV-mode remote hint overlapping controls on `/news` at 1440x900. The evidence package includes the screenshot and computed bounds.

The local remediation log contains 18 findings: 17 marked corrected and one open. Three additional material concerns are source-level risks only, not confirmed visual defects: Broadcast Hub opacity, Media Context Menu opacity, and Audio Player Bar mixed opacity/blur. These require rendered compositing evidence before deciding on changes.

Confirmed functional findings: 0 in this limited visual/evidence pass. No exhaustive functional audit was completed, so this does not establish defect-free behavior. The original independent review's 66 finding files were unavailable; they remain unclassified, not reconciled.

## Stage 02B material findings

KUI-MAT-001 through KUI-MAT-009 have implementation corrections recorded in `STAGE-02B-REPORT.md`; runtime evidence is limited to exercised Chromium routes and states. KUI-MAT-010 is partial because the generated inventory does not replace contextual review of every material declaration. No independent acceptance is claimed. Four registered roles remain prepared or unmounted: Assistant workspace, Control Centre, submenu and bottom sheet.

## Stage 01B independent findings

KUI-COL-001, 002, 003, 004 and 006 are corrected within the audited resolver, settings consumers and cinema aliases. KUI-COL-005 is partial: the explicit baseline and guard cover 6,930 inventory IDs, with 597 declarations manually reviewed, 8 fixed exceptions and 6,325 consumers still explicitly unverified. See `STAGE-01B-REPORT.md` for each root cause, change, test, visual evidence and limitation. These dispositions are implementation records only; independent acceptance remains pending.

## Stage 03 geometry findings

KUI-GEO-001 through KUI-GEO-010 are registered in `DEFECT-REGISTER.json` and summarized with their dispositions in `STAGE-03-REPORT.md`. The shared geometry, type and motion preferences, semantic spacing and focus rules are implemented. Findings for complete nested-surface review, target measurements, hub detail, material compositing and exhaustive runtime census remain partial. Desktop, tablet and mobile production captures do not establish native or physical-device behavior.
