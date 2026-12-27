# Kinora v0.7.0: 0.7.0 Development Target (Unreleased)

**Unreleased development snapshot:** 2026-12-24<br>
**Channel:** development

This development branch targets Kinora 0.7.0. The backlog and UI work are ongoing; no public release or completed feature is implied.

## UI Upgrades

- **Notification Center read feedback:** Improved compact Notification Center layout and accessible notification read-state controls.
  Read-state feedback and compact geometry were verified across browser viewport scenarios. This is a scoped Notification Center change, not a claim of full AI activity history, export or retention support.
- **Setup Studio: pick up where you left off:** Setup now brings its steps into a guided workspace, with a checklist, source-specific fields, and Back and Continue controls. Save and leave or set up later, then resume setup from Settings.
  Your saved setup checkpoint distinguishes completed, deferred, and unfinished steps. Unsubmitted source details stay available while you move between steps in the same session. Saving your place does not save an unfinished source or confirm that its media will play.
- **Clearer pinned and compact sidebar navigation:** Navigation groups, selected pages, and focus states are easier to track in pinned and compact sidebar modes. Closing a focused compact navigation menu with Back or Escape restores focus to its opener.
  Existing media routes remain available. Improved hover, selected-route and focus states were checked with mouse, keyboard, touch and mapped navigation in browser tests. Physical TV controls and installed-device checks remain separate.

## Books and Reading

- **Bookshelf storage and recovery:** Existing saved books are retained when the bookshelf reaches capacity, instead of silently evicting them.
  The 60-book limit now refuses new durable entries before caching. A session-only book remains readable for the current session. Cache failure and interrupted writes retain an explicit recovery state rather than claiming a successful save. Browser storage checks were completed; installed-device certification remains separate.

## Reliability Improvements

- **Release note acknowledgement recovery:** Release note choices now remain open if storage refuses the acknowledgement, so a user can retry without losing their choice.
  Acknowledgements are confirmed against the active profile, and individual feature read failures have a retry control. Release note integration is development work; publication is not implied.

## Engineering and Infrastructure Notes

- **Development Version Target:** Development now targets 0.7.0; the existing stable release and main branch are unchanged.
  Release publication and feature completion require separate verification and owner approval.
- **Structured changelog transaction and review workflow:** Reviewed, version-bound change fragments feed the offline app history and release documents through the same generator.
  Output staging, file flushing, writer exclusion and conflict-aware retry preserve pending inputs until the authoritative database and derived documents are committed. Version validation and CI remain read-only; source-delta counts cannot claim completed features.
- **Require Visual Acceptance in Promotion Readiness:** Promotion readiness now requires the exact CI attempt to include a successful visual acceptance job.
  A focused workflow regression test covers missing, duplicate, skipped and failed visual jobs. Hosted visual and native acceptance remain required for each candidate.
