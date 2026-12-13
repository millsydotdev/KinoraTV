# Kinora Spatial Glass Programme

Stage 00B's engineering baseline is conditionally accepted; its exhaustive visual audit remains open. Stage 01 implements the shared color foundation. Later stages remain planned, and only the independent reviewer may accept a stage.

- [Unified v0.6.2 programme baseline](UNIFIED-PROGRAMME-BASELINE.md): repository reconciliation, frontend coverage, visual and functional findings, package dependencies, onboarding coordination and current verification status.

- [Roadmap](PROGRAMME-ROADMAP.md)
- [Baseline](BASELINE.md)
- [UI source inventory](UI-INVENTORY.md) and [machine-readable inventory](UI-INVENTORY.json)
- [Workgroup 01 repository reconciliation](WORKGROUP-01-RECONCILIATION.md), [accessibility register](ACCESSIBILITY-REGISTER.json), and [source route/mount map](SOURCE-ROUTE-MOUNT-MAP.json)
- [Captured-state and requested-surface checklist](UI-STATE-CHECKLIST.json)
- [Defect register](DEFECT-REGISTER.md) and [machine-readable register](DEFECT-REGISTER.json)
- [Design standard](DESIGN-STANDARD.md)
- [Color architecture](COLOUR-ARCHITECTURE.md)
- [Color token register](COLOUR-TOKEN-REGISTER.json)
- [Color usage inventory](COLOUR-USAGE-INVENTORY.json)
- [Retained fixed-color exceptions](COLOUR-EXCEPTIONS.md)
- [Review ledger](REVIEW-LEDGER.md)
- [Native and Android validation](NATIVE-SMOKE-RESULTS.md)
- [Stage 00 report](STAGE-00-REPORT.md)
- [Stage 00B consolidation report](STAGE-00B-REPORT.md)
- [Stage 01 color architecture report](STAGE-01-REPORT.md)

The complete evidence archive is local-only at `.local/stage00b/Kinora-v0.6.2-Stage-00B-Complete-UI-Baseline.zip`; its SHA-256 is beside it. Large captures and private user evidence are excluded from Git.

Stage 01 browser evidence and the review gallery are local-only at `.local/stage01/Kinora-v0.6.2-Stage-01-Colour-Architecture-Review.zip`; its SHA-256 is beside it. The archive uses demonstration content and excludes saved sources.

- [Stage 02 report](STAGE-02-REPORT.md)
- [Material architecture](MATERIAL-ARCHITECTURE.md), [rendering decision](RENDERING-ARCHITECTURE-DECISION.md), [Material Lab report](MATERIAL-LAB-REPORT.md) and [captures](material-lab-evidence/README.md), [Workgroup 04 implementation and performance report](WORKGROUP-04-MATERIAL-IMPLEMENTATION-REPORT.md) and [evidence](workgroup-04-evidence/README.md), [presets](MATERIAL-PRESETS.md), [fallbacks](MATERIAL-FALLBACKS.md), [performance](MATERIAL-PERFORMANCE.md), [machine-readable surface inventory](MATERIAL-SURFACE-INVENTORY.json), and [role register](MATERIAL-ROLE-REGISTER.json)
- [Stage 02 validation results](STAGE-02-TEST-RESULTS.md)
- [Stage 03 report](STAGE-03-REPORT.md), [geometry architecture](GEOMETRY-ARCHITECTURE.md), [token register](GEOMETRY-TOKEN-REGISTER.json), [usage inventory](GEOMETRY-USAGE-INVENTORY.json), [typography](TYPOGRAPHY-STANDARD.md), [spacing](SPACING-STANDARD.md), [iconography](ICONOGRAPHY-STANDARD.md), [motion](MOTION-STANDARD.md), and [focus](FOCUS-ARCHITECTURE.md)
- [Stage 06B onboarding master blueprint](ONBOARDING-MASTER-BLUEPRINT.md): source-backed current-state assessment and proposed experience architecture. No production redesign is approved by this document.
- [Stage 06B Phase 2 experience architecture](ONBOARDING-PHASE-2-ARCHITECTURE.md) and [visual direction gallery](ONBOARDING-DIRECTION-GALLERY.md): journeys, dependencies, integrations, screen inventory and three owner-review concepts.
- [Stage 06B Phase 3 high-fidelity onboarding gallery](ONBOARDING-PHASE-3-GALLERY.md): 19 individual screens with desktop, phone and TV compositions, conditional journeys, interaction/state inventory, capability truth and implementation dependencies. Design evidence only; production UI is not authorized by this phase.
- [Stage 06B Phase 4 interactive onboarding prototype](onboarding-phase4-prototype/README.md): local React preview, isolation boundaries, user journeys, and [design QA](onboarding-phase4-prototype/design-qa.md). No production onboarding or configuration service was changed.
- [Stage 06B Phase 01 implementation ledger](ONBOARDING-PHASE-01-LEDGER.md): owner-authorized production implementation progress for groups 01A–01Q, verification and remaining acceptance. Work is in progress; the visual direction is not accepted.
- [Phase 01 production evidence gallery](onboarding-phase01-evidence/README.md): actual `/setup` implementation captures and the preserved references used for review.

## Stage 06B reference and publication milestones

Original Continue Player Redesign C01. Source reconciled at `f08c9971216fb1f3bb62d263df887a93661f70ed`; the earlier published comparison is pinned to `40f2afdd292a1391a98980137f6cade83edb8568`, not to a changing branch tip. The original handoff used documentation commits as its milestones, not a hosted certification or an issue-tracker status.

| Milestone | Published reference | Current index and boundary |
| --- | --- | --- |
| [`c07bd29`: onboarding master blueprint](https://github.com/millsydotdev/KinoraTV/commit/c07bd2903a4d18e07b85e071085ee0548ec3b5f3) | [Pinned blueprint](https://github.com/millsydotdev/KinoraTV/blob/40f2afdd292a1391a98980137f6cade83edb8568/docs/design/spatial-glass-programme/ONBOARDING-MASTER-BLUEPRINT.md) | [Current blueprint](ONBOARDING-MASTER-BLUEPRINT.md) is the Stage 06B experience index, not platform certification. |
| [`514094b`: Phase 2 experience architecture and concepts](https://github.com/millsydotdev/KinoraTV/commit/514094b0e7efd3b8fb87ee3e5dd95380216b439f) | [Pinned experience architecture](https://github.com/millsydotdev/KinoraTV/blob/40f2afdd292a1391a98980137f6cade83edb8568/docs/design/spatial-glass-programme/ONBOARDING-PHASE-2-ARCHITECTURE.md) and [pinned direction gallery](https://github.com/millsydotdev/KinoraTV/blob/40f2afdd292a1391a98980137f6cade83edb8568/docs/design/spatial-glass-programme/ONBOARDING-DIRECTION-GALLERY.md) | [Current architecture](ONBOARDING-PHASE-2-ARCHITECTURE.md) and [direction gallery](ONBOARDING-DIRECTION-GALLERY.md) distinguish recommendation, direction, and approval. The three historical concepts are not product screens. |
| Programme and independent review | [Pinned programme index](https://github.com/millsydotdev/KinoraTV/blob/40f2afdd292a1391a98980137f6cade83edb8568/docs/design/spatial-glass-programme/README.md) and [pinned roadmap](https://github.com/millsydotdev/KinoraTV/blob/40f2afdd292a1391a98980137f6cade83edb8568/docs/design/spatial-glass-programme/PROGRAMME-ROADMAP.md) | The [roadmap](PROGRAMME-ROADMAP.md), [review ledger](REVIEW-LEDGER.md) and [production evidence index](../PRODUCTION-GALLERY.md) remain separate authorities. Prior implementation or a retained package plan does not authorize a new stage, package, publication or release. |

The [original reference recovery](../../release/v0.6.2-275-row-disposition.md#onboarding-reference-recovery) is distinct from the exploratory directions. The [selected desktop Welcome](onboarding-phase4-prototype/review-evidence/approved-welcome-reference.webp), [recovered Configuration Studio](onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp), and [cool astronaut TV Welcome](onboarding-phase4-prototype/review-evidence/references/television-welcome.webp) are three distinct tracked WebP assets, independently inspected under original 223. The [production comparison index](onboarding-phase01-evidence/README.md) links these to properly scoped captures. No missing concept or reference was regenerated, and no provenance, content licence, production visual approval or hardware verification was inferred.

The pinned public documents and both milestone links were opened read-only. Git ancestry independently confirms both milestone commits under that public snapshot and the later source snapshot. All 109 and 140 document-relative targets respectively across the six named authority documents resolved to tracked paths in those snapshots; this is file-link verification, not discovery of missing private archives, verification of URL fragments or a fresh runtime/visual run. Package 01's historical authorization and Package 02's retained scoped implementation record are separate from independent acceptance, and the roadmap still requires separate approval for additional package work. Do not advance based on publication of these references alone.
