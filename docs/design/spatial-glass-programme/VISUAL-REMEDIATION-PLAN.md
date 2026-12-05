# Prioritised visual remediation plan

**Audit date:** 2026-12-05
**Scope:** Recommendations mapped to the existing eight packages and current stages. No implementation or future-stage authorization is implied.

## Priority order

| Order | Finding(s) | Recommended work | Existing owner |
|---|---|---|---|
| 1 | KUI-AUD-001, 002, 008 | Correct sample progress, sample playback actions and browser-preview capacity claims. Keep “scheduled”, “tuned”, “connecting” and “playing” semantically separate. | Package 01 Stage 07; Package 02 Stages 10-11; Package 05 Stage 17B only where real device capacity is shown. |
| 2 | KUI-AUD-003, 011 | Resolve existing artwork mapping/fallbacks; recompose resource cards for identity, resource type, capability and metadata without wrapped controls. | Package 02 Stage 10; Package 03 Stages 13-15; Package 04 Stages 16A-16B and 16C. |
| 3 | KUI-AUD-006 | Compare actual default Spatial Glass to approved references using matched captures. Resolve whether canvas tint and slate surfaces belong together before changing tokens. | Package 01 Stages 01-04A; owner palette decision required. |
| 4 | KUI-AUD-009, 010 | Reflow or expose the Guide category rail; group Guide tools and improve shared menu material, placement, action emphasis, keyboard/remote behavior and focus restoration. | Package 02 Stage 08; shared overlay completion in Package 01 Stage 05. |
| 5 | KUI-AUD-005, 012, 013 | Correct Setup progress clipping, remove unnecessary duplicate Sources action, and group Settings destinations by user intent. | Package 01 Stage 06B; Package 04 Stage 16C; Package 05 Stage 17A. |
| 6 | KUI-AUD-014 and KUI-AUD-004 | Use semantic/non-color chart encoding; make media-family directory layouts more useful while retaining shared component consistency. | Package 04 Stage 16C; Package 03 Stages 13-15; token implementation remains Package 01 Stages 01-03. |
| 7 | KUI-AUD-007 | Verify, date and attribute provider claims; label source-reported facts separately from Kinora checks. | Package 02 Stage 12 with Package 04 provenance work. |

## Package map

### Package 01: visual foundation and application shell

- **Stages 01-04A:** Use matched production captures to compare the Spatial Glass default, environment tints and role materials. Preserve user preferences and Classic. Resolve KUI-AUD-006 through owner visual comparison; no token-only acceptance.
- **Stage 05:** Complete context menus, nested menus, popovers, tooltips, dialogs and notifications with anchoring, edge collision, layer ownership, keyboard support and focus restoration. Use KUI-AUD-010 evidence from Home and Guide.
- **Stages 06/06B/07:** Retain the shell structure while simplifying route-level action duplication, fix Setup clipping (KUI-AUD-005), make sample-mode Home actions and local metrics truthful (KUI-AUD-001/002/008), and ensure first-run/sample disclosures are revisitable.
- **Acceptance evidence:** Bright/dark media backgrounds, alternate palette/material choices, reduced transparency, 320/375 widths, focus/pressed states, and exact action availability.

### Package 02: television and cinema

- **Stage 08:** Preserve the Guide’s duration mapping and timeline geometry. Correct category rail clipping (KUI-AUD-009), tune popover density (KUI-AUD-010), and complete selected/focus/current/playing distinction across time zoom, row density and view modes.
- **Stage 09:** Validate Catch-up/DVR states against native capability and storage, not browser fixtures.
- **Stage 10:** Reconcile sample watch progress and no-source actions (KUI-AUD-001/002); repair designed episode/recommendation fallbacks (KUI-AUD-003); reduce repeated actions in episode details.
- **Stage 11:** Capture truthful loading, playback, delayed/timeshift, failure/recovery, subtitles and persistent dock states over bright/dark moving media.
- **Stage 12:** Verify source claims and channel/service status labels. Keep availability, current schedule, active selection and actual playback separate.
- **Acceptance evidence:** Source-present and source-absent controls, live status matrix, native storage, actual playback and recovery, plus direct screenshots at representative viewport widths.

### Package 03: audio, reading and specialist hubs

- **Stages 13-15:** Recompose Radio, Music, Podcasts, Audiobooks, Books and other expanded families around listen/read/watch/browse tasks. Fix wrapped metadata and actions (KUI-AUD-011), distinguish playback-capable sources from catalogues, and show genuine queue/playback status only when active.
- **Acceptance evidence:** Representative playable, empty, unavailable, imported and long-title cards; active queue and reader/audio controls; compact and large-text layouts.

### Package 04: providers, identity, artwork, library and sources

- **Stages 16/16A/16B:** Preserve source/provenance boundaries; verify title identity and art resolution; keep blank art from looking broken (KUI-AUD-003); confirm provider claims (KUI-AUD-007).
- **Stage 16C:** Improve Library provenance and chart roles (KUI-AUD-001/014), remove duplicate empty-state/header Add Source action (KUI-AUD-012), and provide artwork status categories. Do not promote sample activity to personal analytics.
- **Acceptance evidence:** Sample versus personal profiles, local versus imported resources, artwork matched/missing/failed/pending, light/dark/custom accent and data labels without color reliance.

### Package 05: settings and hardware studios

- **Stage 17A:** Organize settings around user goals and reduce the flat peer list (KUI-AUD-013); make previews correspond to the actual resolved interface.
- **Stage 17B:** Show only platform-supported capabilities. Keep app storage, free device capacity, indexed media and recording allocation distinct. Do not expose the fixed browser fallback as measured capacity (KUI-AUD-008).
- **Acceptance evidence:** Native runtime capability snapshots, unavailable device states, narrow/large text layout and truthful units/scope for every metric.

### Packages 06-08

This audit creates no new scope in Packages 06 or 07. Package 08 remains responsible for integrated responsive, accessibility, localization, performance and independent acceptance after its existing authorization path. No package is accepted by these documents.

## Cross-package evidence contract

For each remediation, keep the audited source ref, route, viewport, theme/material preferences, fixture provenance and screenshot hashes. Capture the corrected production state after implementation and compare with the same environment. Record keyboard/remote and responsive outcomes separately from visual stills. Keep the existing `DEFECT-REGISTER.json` counts and all stage identifiers intact until the authorized owner/reviewer performs formal reconciliation.
