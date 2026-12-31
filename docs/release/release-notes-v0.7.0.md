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
- **Guide touch targets and Reader navigation:** When touch is the primary input, the Guide keeps the favourite control visible beside the channel. In the Reader, pressing past the first or last chapter keeps your reading position.
  Mounted checks covered coarse pointer controls, independent tune and favourite actions, and keyboard navigation at both ends of a book. Device layouts remain under review.

## Design Improvements

- **Appearance previews follow system changes:** The material preview and its status follow changes to system display preferences while you edit. Your saved settings stay separate from the preview.
  Checked preference changes during an open draft. Actual display contrast and TV layouts still need visual review.

## Audio and Podcasts

- **Audio selections stay with the current profile:** Music and Audiobooks discard unresolved play requests instead of starting them later when the queue changes. Profile-bound Search selections stop if the listener changes before the screen opens.
  Checked delayed route changes and queue updates with sample profiles. Native playback and connected device handoff still need verification.

## Books and Reading

- **Bookshelf storage and recovery:** Existing saved books are retained when the bookshelf reaches capacity, instead of silently evicting them.
  The 60-book limit now refuses new durable entries before caching. A session-only book remains readable for the current session. Cache failure and interrupted writes retain an explicit recovery state rather than claiming a successful save. Browser storage checks were completed; installed-device certification remains separate.

## Server and Devices

- **Clearer input and voice feedback:** Controller setup distinguishes an unavailable scan from an empty result. Voice search identifies reported permission, microphone and speech service failures and offers typed search.
  Checked with authored controller and recognition events. Keyboard binding changes require storage confirmation. Physical controllers and microphones still need separate checks.
- **Paired rooms show which players confirmed a command:** With SyncPlay enabled and a compatible server, open the same on-demand video on each device and consent to join a room. The host can share playback controls and transfer hosting to another member.
  Paired playback is off by default. Each device needs its own access to the video. The room checks the edition, shows player timing and keeps a server response separate from confirmation by each player.

## Source Integrations

- **Retire outdated connection results:** Changes to library availability and metadata consent retire pending lookups. Room membership controls check whether the original session still owns a reply.
  Checked with authored service responses. These changes do not enable synchronized playback or certify any external service.

## Reliability Improvements

- **Release note acknowledgement recovery:** Release note choices now remain open if storage refuses the acknowledgement, so a user can retry without losing their choice.
  Acknowledgements are confirmed against the active profile, and individual feature read failures have a retry control. Release note integration is development work; publication is not implied.
- **Setup checks saved progress before retrying:** If a setup save fails, Retry keeps your intended step. If the saved checkpoint has changed elsewhere, Setup stops and explains how to reopen the newer progress.
  Mounted checks covered ignored writes, migrated profiles, a failed reset and a newer checkpoint arriving during recovery. Simultaneous writes from multiple windows still need device verification.
- **Device discovery and recording feedback:** A failed device search has a separate message from an empty scan. Recording protection changes report the result for the selected recording.
  Checked the controls with authored service responses. Real receiver discovery and recording storage remain subject to desktop verification.
- **Paired libraries retire old profile data:** Changing the active profile or Kids mode retires the previous connection. An older sync response can no longer restore the previous profile's library.
  Settings reports when access is refused or a library is unavailable. Reconnect with the intended profile before resuming personal sync.

## Engineering and Infrastructure Notes

- **Development Version Target:** Development now targets 0.7.0; the existing stable release and main branch are unchanged.
  Release publication and feature completion require separate verification and owner approval.
- **Structured changelog transaction and review workflow:** Reviewed, version-bound change fragments feed the offline app history and release documents through the same generator.
  Output staging, file flushing, writer exclusion and conflict-aware retry preserve pending inputs until the authoritative database and derived documents are committed. Version validation and CI remain read-only; source-delta counts cannot claim completed features.
- **Require Visual Acceptance in Promotion Readiness:** Promotion readiness now requires the exact CI attempt to include a successful visual acceptance job.
  A focused workflow regression test covers missing, duplicate, skipped and failed visual jobs. Hosted visual and native acceptance remain required for each candidate.
- **Source inventory and desktop target checks:** The production inventory links controls and native calls to source revisions. Desktop package verification rejects mismatched target names and repeated asset assignments.
  Checked static source links and authored package manifests. Signature verification, release approval and platform installation checks remain separate.
