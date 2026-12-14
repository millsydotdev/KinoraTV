# Stage 06B Phase 3: High-fidelity onboarding gallery

**Status:** historical design exploration and visual evidence only. No production UI is approved by this document. The earlier Adaptive Hybrid working direction is superseded by the owner's 2026-12-05 direction: cinematic living-room welcome, Spatial Configuration Studio for Advanced Setup, and a purpose-built television welcome. Preserve this gallery as evidence, not as a final visual specification. `/impeccable init` remains skipped as requested.

**Branch:** `v0.6.2`, based on `514094b`. This work preserves the unrelated Chat 1 working-tree changes. The mockups are individually rendered assets, not a contact sheet.

## What this phase establishes

The first cinematic welcome concept supplies the atmospheric entry point. Adaptive Hybrid supplies the guided Easy Setup path and the independent Advanced Setup workspace. The workspace takes its organizational cues from Spatial Configuration Studio while reducing its density: grouped tasks, adjacent status and next action, progressive disclosure, and no requirement to finish every section before entering Kinora.

The compositions reuse the current Spatial Glass semantic color roles, existing typography and spacing guidance, rounded geometry, Tabler icon glyphs, and the repository's real Kinora favicon. They do not change the global palette, establish a new token set, choose an appearance default, or make a platform support claim. Teal is reserved for primary action, selected state, and focus; amber marks uncertain or unavailable capability. Background artwork appears only on the welcome screen.

The visual language keeps a distinction between what a user prefers, what the app has detected, what the platform accepted, and what is actually in use. Examples are marked illustrative. A selected interest is not a connected source; an imported playlist is not verified playback; an advertised audio format is not observed output.

## Gallery and source files

Every screen below has a 1440 × 900 desktop composition, a 1920 × 1080 large-display composition, and a 390 × 844 phone composition. The full setup journey also has paired 1920 × 1080 and 3840 × 2160 TV compositions. Welcome, Advanced Setup, and device-capability screens were the initial TV studies; the remaining TV screens extend focus treatment and viewing-distance scale through the complete journey. Three representative 834 × 1194 tablet layouts cover welcome, Add Media, and server connection.

The editable SVGs and 19 optimized WebP desktop previews are included in this review package. Full-resolution PNG exports are preserved outside Git at `/home/millsy/dev/TVMovie-onboarding-originals-2026-12-05/phase3/screens/` (98 PNGs, 146 MB); SHA-256 comparison against the preserved originals completed with no mismatches. These are design targets, not evidence that Kinora currently runs on every named device or that a physical remote/gamepad has passed acceptance.

### Primary surfaces

#### 1. Welcome and entry

Atmospheric living-room scene, concise introduction, optional interest choices, Easy Setup as the primary action, and visible Advanced Setup, Restore, Explore samples, Set up later, and Accessibility entry points. The copy states that a Kinora account is not required and that optional services can need their own accounts or network access.

![Welcome and entry experience](onboarding-phase3/previews/01-welcome-1440x900.webp)

Files: [large desktop SVG](onboarding-phase3/screens/01-welcome-1920x1080.svg) · [phone SVG](onboarding-phase3/screens/01-welcome-390x844-mobile.svg) · [tablet SVG](onboarding-phase3/screens/01-welcome-834x1194-tablet.svg) · [TV 1920 SVG](onboarding-phase3/screens/01-welcome-1920x1080-tv.svg) · [TV 3840 SVG](onboarding-phase3/screens/01-welcome-3840x2160-tv.svg) · [editable 1440 SVG](onboarding-phase3/screens/01-welcome-1440x900.svg) · [background art asset](onboarding-phase3/assets/welcome-environment.png)

#### 2. Easy Setup or Advanced Setup

Easy Setup is a short, guided route with only selected branches. Advanced Setup opens a workspace where sections can be configured independently. Backup restore, sample content, and deferral remain secondary entry points.

![Choose a setup path](onboarding-phase3/previews/02-setup-mode-1440x900.webp)

Files: [large desktop SVG](onboarding-phase3/screens/02-setup-mode-1920x1080.svg) · [phone SVG](onboarding-phase3/screens/02-setup-mode-390x844-mobile.svg) · [TV 1920 SVG](onboarding-phase3/screens/02-setup-mode-1920x1080-tv.svg) · [TV 3840 SVG](onboarding-phase3/screens/02-setup-mode-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/02-setup-mode-1440x900.svg)

#### 3. Media interests

Users select the experiences they want to configure. Only relevant steps follow. Music and audiobooks remain honest about their current browse/discovery role instead of implying a complete source or playback integration.

![Select media interests](onboarding-phase3/previews/03-interests-1440x900.webp)

Files: [large desktop SVG](onboarding-phase3/screens/03-interests-1920x1080.svg) · [phone SVG](onboarding-phase3/screens/03-interests-390x844-mobile.svg) · [TV 1920 SVG](onboarding-phase3/screens/03-interests-1920x1080-tv.svg) · [TV 3840 SVG](onboarding-phase3/screens/03-interests-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/03-interests-1440x900.svg)

#### 4. Unified Add Media

Location comes before content family. Local or mounted folders, an existing media server, and OS-mounted network shares branch into compatible content types. No network discovery starts automatically.

![Choose a media location and experience](onboarding-phase3/previews/04-add-media-1440x900.webp)

Files: [large desktop SVG](onboarding-phase3/screens/04-add-media-1920x1080.svg) · [phone SVG](onboarding-phase3/screens/04-add-media-390x844-mobile.svg) · [tablet SVG](onboarding-phase3/screens/04-add-media-834x1194-tablet.svg) · [TV 1920 SVG](onboarding-phase3/screens/04-add-media-1920x1080-tv.svg) · [TV 3840 SVG](onboarding-phase3/screens/04-add-media-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/04-add-media-1440x900.svg)

#### 5. Library classification and folder configuration

Selected locations are reviewed before a scan. The user classifies the library, keeps originals in place by default, and reviews duplicate handling. Folder-picker permission remains a system action; no filesystem scan is implied by the static preview.

![Classify a media folder](onboarding-phase3/previews/05-library-classification-1440x900.webp)

Files: [large desktop](onboarding-phase3/screens/05-library-classification-1920x1080.svg) · [phone](onboarding-phase3/screens/05-library-classification-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/05-library-classification-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/05-library-classification-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/05-library-classification-1440x900.svg)

#### 6. Accounts, services, and integrations

Services are grouped by purpose, with maturity and verification shown next to each item. Server, list-sync, metadata, podcast/catalogue, and connected-device paths are not treated as one universal account. Proposed and unsupported connections cannot be selected as available.

![Review optional service integrations](onboarding-phase3/previews/06-integrations-1440x900.webp)

Files: [large desktop](onboarding-phase3/screens/06-integrations-1920x1080.svg) · [phone](onboarding-phase3/screens/06-integrations-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/06-integrations-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/06-integrations-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/06-integrations-1440x900.svg)

#### 7. Advanced Setup overview

An overview of Personalisation, Media libraries, TV sources, Accounts and services, Audio and video, Devices and input, and Privacy and backup. Section badges reflect the proposed capability state, not a fabricated completion meter. Users can enter any section directly and leave setup at any time.

![Advanced Setup workspace](onboarding-phase3/previews/07-advanced-overview-1440x900.webp)

Files: [large desktop](onboarding-phase3/screens/07-advanced-overview-1920x1080.svg) · [phone](onboarding-phase3/screens/07-advanced-overview-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/07-advanced-overview-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/07-advanced-overview-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/07-advanced-overview-1440x900.svg)

#### 8. Audio, speaker, and hardware capability states

Preference, detected capability, selected output, and effective output remain separate. Not reported, not detected, not exposed, and unavailable are distinct statuses. Equaliser and dialogue controls point to the existing Player Control Hub; speaker selection, channel test, and calibration stay unavailable until a native capability can be reported and verified.

![Audio and device capability states](onboarding-phase3/previews/08-hardware-capabilities-1440x900.webp)

Files: [large desktop](onboarding-phase3/screens/08-hardware-capabilities-1920x1080.svg) · [phone](onboarding-phase3/screens/08-hardware-capabilities-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/08-hardware-capabilities-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/08-hardware-capabilities-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/08-hardware-capabilities-1440x900.svg)

#### 9. Review and completion

Review is read-only until the user starts a specific operation. It summarizes interest choices and connection status, describes what will happen next, and routes into the chosen destination. It does not claim that setup work has completed in the background.

![Review and completion](onboarding-phase3/previews/09-review-completion-1440x900.webp)

Files: [large desktop](onboarding-phase3/screens/09-review-completion-1920x1080.svg) · [phone](onboarding-phase3/screens/09-review-completion-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/09-review-completion-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/09-review-completion-3840x2160-tv.svg) · [editable SVG](onboarding-phase3/screens/09-review-completion-1440x900.svg)

### Conditional surfaces and recovery

These ten compositions extend the nine primary screens into revisitable settings and conditional branches. Each also has desktop, large desktop, phone, and TV 1920/3840 variants.

| Surface | Composition | Files |
|---|---|---|
| Appearance and accessibility | [Preview](onboarding-phase3/previews/10-appearance-accessibility-1440x900.webp) | [Phone](onboarding-phase3/screens/10-appearance-accessibility-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/10-appearance-accessibility-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/10-appearance-accessibility-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/10-appearance-accessibility-1440x900.svg) |
| Household profiles and parental controls | [Preview](onboarding-phase3/previews/11-household-profiles-1440x900.webp) | [Phone](onboarding-phase3/screens/11-household-profiles-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/11-household-profiles-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/11-household-profiles-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/11-household-profiles-1440x900.svg) |
| Media server connection | [Preview](onboarding-phase3/previews/12-media-server-connection-1440x900.webp) | [Phone](onboarding-phase3/screens/12-media-server-connection-390x844-mobile.svg) · [Tablet](onboarding-phase3/screens/12-media-server-connection-834x1194-tablet.svg) · [TV 1920](onboarding-phase3/screens/12-media-server-connection-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/12-media-server-connection-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/12-media-server-connection-1440x900.svg) |
| TV playlist and programme guide | [Preview](onboarding-phase3/previews/13-tv-source-guide-1440x900.webp) | [Phone](onboarding-phase3/screens/13-tv-source-guide-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/13-tv-source-guide-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/13-tv-source-guide-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/13-tv-source-guide-1440x900.svg) |
| Backup inspection and restore | [Preview](onboarding-phase3/previews/14-backup-inspection-1440x900.webp) | [Phone](onboarding-phase3/screens/14-backup-inspection-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/14-backup-inspection-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/14-backup-inspection-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/14-backup-inspection-1440x900.svg) |
| Connection error and continuation | [Preview](onboarding-phase3/previews/15-recovery-continuation-1440x900.webp) | [Phone](onboarding-phase3/screens/15-recovery-continuation-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/15-recovery-continuation-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/15-recovery-continuation-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/15-recovery-continuation-1440x900.svg) |
| Family-specific music, radio, podcast, audiobook and book setup | [Preview](onboarding-phase3/previews/16-family-sources-1440x900.webp) | [Phone](onboarding-phase3/screens/16-family-sources-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/16-family-sources-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/16-family-sources-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/16-family-sources-1440x900.svg) |
| Privacy and permission disclosure | [Preview](onboarding-phase3/previews/17-privacy-permissions-1440x900.webp) | [Phone](onboarding-phase3/screens/17-privacy-permissions-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/17-privacy-permissions-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/17-privacy-permissions-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/17-privacy-permissions-1440x900.svg) |
| Device and controller pairing | [Preview](onboarding-phase3/previews/18-device-pairing-1440x900.webp) | [Phone](onboarding-phase3/screens/18-device-pairing-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/18-device-pairing-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/18-device-pairing-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/18-device-pairing-1440x900.svg) |
| Background preparation and task state patterns | [Preview](onboarding-phase3/previews/19-preparation-states-1440x900.webp) | [Phone](onboarding-phase3/screens/19-preparation-states-390x844-mobile.svg) · [TV 1920](onboarding-phase3/screens/19-preparation-states-1920x1080-tv.svg) · [TV 3840](onboarding-phase3/screens/19-preparation-states-3840x2160-tv.svg) · [SVG](onboarding-phase3/screens/19-preparation-states-1440x900.svg) |

The 98 editable SVGs cover 19 screens × 2 desktop sizes, 19 phone sizes, 3 tablet examples, and 19 screens × 2 television sizes. Matching full-resolution PNG renders remain in the local archive referenced above and were not duplicated into the Git review package. No composite contact sheet is a deliverable.

### Detailed design references

These responsive references are design artefacts only. They do not connect providers, configure hardware or grant permissions.

- [Migration, restoration and household design](ONBOARDING-C07-MIGRATION-HOUSEHOLD.html): a full concept chapter for backup source, inspection, selection, missing folders, account reconnection, migration conflicts, recovery summary and local profiles. Actual chapter renders: [desktop 1440](onboarding-phase3/previews/20-migration-household-1440.webp), [phone 390](onboarding-phase3/previews/20-migration-household-390.webp), [large desktop 1920](onboarding-phase3/previews/20-migration-household-1920.webp). These are scrolling design documents, not app runtime or TV certification.

- [Accounts and integrations: connection states](ONBOARDING-C06-INTEGRATION-STATES.html)
- [Audio and Display Studio: output states and speaker layouts](ONBOARDING-C08-AUDIO-DISPLAY-CONCEPT.html)
- [Devices and input: controller, casting, mic and trusted clients](ONBOARDING-C09-DEVICES-CONCEPT.html)

## Journey and navigation model

```mermaid
flowchart TD
  W[Welcome] -->|Easy Setup| M[Choose interests]
  W -->|Advanced Setup| A[Advanced Setup workspace]
  W -->|Restore| B[Inspect backup]
  W -->|Explore| S[Sample content, clearly labelled]
  W -->|Set up later| H[Kinora Home]
  M --> P[Appearance and accessibility]
  P --> L[Add media: location then content]
  L --> F[Classify library or configure source]
  F --> I[Optional services and integrations]
  I --> R[Read-only review]
  R --> H
  A --> A1[Personalisation]
  A --> A2[Media libraries and sources]
  A --> A3[Accounts and services]
  A --> A4[Audio, video, devices]
  A --> A5[Privacy and backup]
  A1 --> A
  A2 --> A
  A3 --> A
  A4 --> A
  A5 --> A
  F --> E[Connection or capability error]
  E -->|Retry or edit| F
  E -->|Continue without it| A
```

### Interaction and navigation contracts

- Easy Setup and Advanced Setup call the same existing configuration, source, profile, and settings services. They are two entry paths over shared state, not duplicate registries or credential stores.
- Each Easy Setup branch is conditional on selected interest. Skipped branches remain available from the Advanced workspace and Settings.
- Advanced Setup sections are independently enterable, revisitable, and deferrable. A section returns to the same workspace with its real persisted state. Save-and-leave is distinct from Continue and does not imply a completed step.
- Forms show exactly when submission sends a request, requests a permission, imports data, or changes local settings. Cancel and back preserve the existing state unless the user confirms a destructive operation.
- Connection failure retains the user's address in the owning secure form, never repeats secrets in status text, and offers retry, edit, or continue without. The mockup's `.example` address is illustrative and is not sent.
- Backup preview is read-only. Apply behavior must say whether it merges or replaces data and explain conflict handling before a write. Cancellation leaves the current installation intact.
- Focus order follows visual order. On TV, focus is outlined independently from selection and does not rely on color or card scaling. Back returns to the previous route/section; leaving the workspace does not discard already saved settings.

## Complete screen and interaction inventory

| ID | Screen / conditional branch | Important states and interactions | Shared owner or dependency |
|---|---|---|---|
| 01 | Welcome and entry | First launch, returning setup, accessibility entry, Easy/Advanced, restore, sample, defer; focused, pressed, disabled and selected interests | Package 01 shell, settings and focus |
| 02 | Setup mode | Easy/Advanced selection, selected/focused mode, backup/sample/defer links | Shared setup routing |
| 03 | Media interests | Empty, selected/unselected, unsupported/unavailable family, branch preview | Existing media-family capabilities; Package 04 |
| 04 | Add Media location | Local, mounted external drive, OS-mounted NAS/share, media server; permission pending/denied, unavailable location | Package 04 source/library contracts; Package 08 permission handling |
| 05 | Library classification | Empty folder, selected folder, access requested/granted/denied, scan ready/running/complete/partial/error, duplicate review | Package 04 library/scanner; Package 08 performance and access |
| 06 | Accounts and integrations | Disconnected, consent/scope, authenticating, connected, partial, expired, revoked, error, proposed, unsupported | Packages 04 and 06; no combined generic account |
| 07 | Advanced Setup workspace | Empty/current/in progress/deferred/attention/complete states, section navigation, save-and-leave, keyboard/remote focus | Package 01 shared settings and navigation |
| 08 | Audio, speakers, display and hardware | Preference, not reported, detected, selected, applied, effective, output observed, unavailable, calibration pending/failed | Package 05 capability APIs and studios |
| 09 | Review and completion | Read-only review, no work yet, in progress, partial success, completed, failed/continue, destination selected | Existing operation services; Package 08 truth and feedback |
| 10 | Appearance and viewing mode | Current theme, preview, apply/cancel, system appearance, text size, contrast, reduced motion/transparency, viewing-distance option | Package 01 theme/settings and Package 08 accessibility |
| 11 | Profiles and parental controls | No profile, current profile, add/edit/cancel, Kids Mode, PIN setup/change/lockout; scoped data review | Existing profile and secure PIN contracts; Package 08 |
| 12 | NAS and media server | Manual address, provider selection, sign-in/pairing, TLS/error, authentication cancelled, connection success/pending, library selection | Package 04 media-server connector; Package 07 TV pairing, if supported |
| 13 | Live TV provider, playlist and guide | Choose existing provider or M3U, import preview, guide optional, match review, failure, refresh/removal; import never implies playback | Existing playlist/XMLTV flows; Packages 04 and 08 |
| 14 | Music, radio, podcasts, audiobooks, books | Family-specific source/list/catalogue path, empty catalogue, OPDS/feed/file import, unsupported playback distinction | Package 04 identity/catalogue; Stages 13-15 |
| 15 | Metadata, artwork and subtitle services | Provider-specific scopes, source precedence, permissions, locale/attribution, cache and refresh, unavailable service | Package 04; no shared generic credential prompt |
| 16 | Backup inspection and restoration | No file, loading/invalid/newer schema, encrypted/locked, preview, merge/replace choice, conflict, apply, cancel, recovery | Existing backup contract must be verified; Package 08 data safety |
| 17 | Device pairing and controller setup | Not paired, instructions/code, pending, paired, expired/cancelled, disconnected, unsupported platform | Package 06 identity/consent, Package 07 devices and inputs |
| 18 | Privacy and permissions | Before/after consent, OS permission pending/granted/denied/revoked, data scope and retention, external contact confirmation; visual reference: screen 17 | Owning service and platform APIs; Package 08 security |
| 19 | Background preparation | Idle, queued, real progress, paused, cancelled, complete, partial and failure; no minimum/artificial progress; state patterns: screen 19 | Only an actual background task service; Package 08 performance |
| 20 | Setup continuation and recovery | Session restored, expired, partial, offline, retry, edit, skip, save and leave; no hidden background operation | Shared settings/session state, Package 08 recovery |
| 21 | Future integrations | Voice, external AI agents, home automation and connected entertainment systems shown as future/unavailable entry points | Package 06 only after owner, API, consent, identity and revocation contracts |

The state inventory is the acceptance checklist for future implementation, not a claim that all states are currently implemented. Loading and progress appear only while the underlying operation reports real work. Every operation needs an empty/initial state, selected/focused state, success only after a confirmed result, and a recoverable failure or deferred route where relevant.

## Responsive and input specifications

| Target | Composition and behavior |
|---|---|
| Desktop / laptop: 1440 × 900 | Primary reference. Keep a readable content measure; use two columns only when tasks compare or pair naturally. Reserve footer actions and avoid nested card stacks. |
| Large desktop: 1920 × 1080 | Preserve the same hierarchy and reading measure. Do not stretch form lines or status labels across the full screen. This size is not a reason to increase information density. |
| Compact desktop / small window | Collapse multi-column forms to one column, allow section labels to wrap, keep fixed actions in the viewport, preserve scroll position, and avoid horizontal scroll. Validate 320, 375, 768, 1024 and 1280 CSS-pixel widths before implementation. |
| Touchscreen tablet: 834 × 1194 | Touch-sized actions and comfortable spacing; single column for forms, two columns only for short independent choices. Respect safe-area insets, orientation changes and virtual keyboard resize. Current assets provide three representative compositions. |
| Android phone: 390 × 844 | One main action per step; stacked options and source forms; scrollable content with an anchored primary action that moves above the virtual keyboard. Keep restore/sample/defer discoverable without equal emphasis. Current assets include all 15 screens at this size. |
| TV / Android TV / Fire TV / TV box: 1920 × 1080 and 3840 × 2160 | Large type and controls, sparse layout, focus ring with clear contrast, remote hints in content flow, no pointer-only action. Tab/arrow directions are predictable; Back, Select, Home and long-press behavior must be explicit. Two resolutions are design references, not support claims. |
| Remote and gamepad | Define a deterministic focus graph per screen, initial focus, next/previous section behavior, modal entry/exit, repeat/hold timing, focus restoration, escape/back behavior, and disabled-item skipping. Selection is separate from focus. Validate with physical remotes/controllers in Package 07. |

Do not put essential text into background art. Long localized labels and large-text settings may change the layout; controls must wrap/reflow instead of clipping. When a virtual keyboard or safe area reduces the viewport, content scrolls and the active field remains visible. Reduced-motion, reduced-transparency, forced-colors and screen-reader semantics must be verified against the actual shared components, not inferred from the static SVG.

## Reusable component specifications

Reuse existing design-system controls, theme semantics and settings services. The following describe composition contracts, not a new component library:

| Pattern | Contract |
|---|---|
| Setup header and progress | Show the current task and accessible full step name. Use progress only for a genuinely finite Easy Setup path; Advanced Setup uses section navigation without a fake total. |
| Welcome action group | One primary Easy Setup action, visible secondary Advanced Setup, and low-emphasis Restore / Explore / Set up later links. Accessibility entry is always findable. |
| Interest option | Label, concise capability-specific description, checkbox/radio semantics, selected and focus states. Only selections change which steps appear. |
| Location selector | Distinguish local path, OS-mounted share, and server address; disclose permission/network action before it happens. |
| Capability status row | Status text plus next action. Never use a green badge to imply connection unless the service confirms it. Provide unavailable reason and alternative where possible. |
| Integration row | Provider/purpose, scope explanation, verified maturity, external-contact disclosure, connect/manage/revoke affordance, and provider-owned auth flow. |
| Advanced section row | Title, human-readable current state, next useful action, and independent focus/selected states. No dense dashboard grid on narrow screens. |
| Review summary | Read-only value/status pairs and edit links back to their owner. Distinguish “selected”, “connected”, “imported”, “matched”, and “playing”. |
| Operation notice | Real loading/result state, concise recovery action, no secret-bearing URL or credential echoes. Unavailable and skipped remain different states. |
| Restore preview | Read-only parsed summary before explicit merge/replace confirmation; cancellation and malformed/newer-file errors preserve current data. |

## Capability and integration dependency matrix

Status labels are evidence state for this proposal. “Implemented” describes an existing capability in the app, not production readiness of this onboarding composition.

| Capability | Current evidence / proposed truthful label | Onboarding boundary | Owner dependency |
|---|---|---|---|
| Semantic themes and Spatial Glass | Implemented shared theme/style foundations; exact default remains owner-controlled | Reuse current preference and preview; never make a new global choice in this phase | Package 01, Stage 17 |
| Accessibility controls | Existing system and design guidance; each control and persistence path requires verification | Entry point on welcome; recheck text size, contrast, motion and transparency in actual runtime | Package 08, Package 01 |
| Local media and folders | Local Media experience exists; picker, permission and scan state need route/platform verification | Request access only after user selects a folder; distinguish OS-mounted NAS from direct network access | Package 04, Package 08 |
| NAS / network shares | Partial: an OS-mounted path or supported server can be used; no automatic discovery | Explain OS mount or manual server address; never scan a subnet in the background | Package 04, Package 07 |
| Plex / Jellyfin / Emby | Existing server code/flows; provider auth, pairing and live connection need verification | Use provider-owned login, explicit endpoint, and returned result; never show illustrative connection as success | Package 04, Package 07 |
| M3U / Xtream / Stalker and XMLTV | Existing guarded import and guide paths; import does not guarantee playback | Ordinary source and guide paths, optional guide, clear preview and match states | Package 04, Package 08 |
| Podcast, OPDS, radio, books | Existing browse/catalogue surfaces and source paths; family-specific first-run flow needs verification | Keep feed/catalogue/file tasks distinct; audiobook playback is not implied by library discovery | Package 04, Stages 13-15 |
| Metadata and artwork | Existing provider paths; attribution, scope, identity and source precedence need verification | Optional, source-attributed, separate from media-server credentials and stream access | Package 04 / 16A-16C |
| Trakt/list sync | Existing code; authorization scopes and direction/conflict behavior need review | Explain read/write direction, list mapping, sync and revoke before authorization | Package 04, Package 06 |
| Spotify / Last.fm | Proposed; no Kinora account connector or playback path is established here | Show unavailable/proposed; never claim Spotify playback | Package 04 and external provider review |
| Cast, DLNA, Kinora Remote, controller | Pairing and device identity require verification | No paired badge until platform confirms; pairing is explicit, cancellable and revocable | Package 06, Package 07 |
| Audio/video output, speakers, display/HDR | Native capability is not reported in these mockups; detection/effective output must be verified | Separate preference from detected, selected, applied and observed output | Package 05 / Stage 17B |
| Backup and restore | A safe end-to-end backup/restore contract is not established by these static comps | Read-only inspection, schema/size/error review, explicit merge/replace, recovery path | Existing storage contract and Package 08 |
| Cloud storage | Unsupported: no connector in current product evidence | Keep unavailable; do not solicit credentials | Package 04 / 06 |
| Voice, external AI agents, home automation | Proposed/future, unavailable in current setup | Entry points may be documented but cannot be offered as active choices | Package 06, owner approval |
| Sample content | Sample mode exists; Chat 1 is separating simulated activity from personal history and gating unsupported playback actions | Label samples, keep them out of personal history/sync, and never promise playback without a source | Package 01/02, KUI-AUD-001/002 |
| Device storage capacity | Browser measurement is unavailable; native edge cases remain open | Show unavailable unless the platform returns a real measurement | Package 01/05, KUI-AUD-008 |

## Accessibility and input requirements

- Reuse the existing focus architecture. Focus is visible, context-appropriate, independent from selected state, and never conveyed by color alone. TV focus does not enlarge or move cards.
- All actions work with keyboard, remote/gamepad, touch and screen readers. Every control has a semantic name, role, state and group label; decorative SVG artwork is hidden from assistive technology.
- Keep hit targets and focus indicators within the approved geometry/spacing standards. Preserve focus when navigating to a child flow and restore it to the invoking item on return.
- Support browser/system text scaling, large text, localization, forced colors, high contrast, reduced motion and reduced transparency. Do not rely on glass blur to carry separation or contrast.
- Describe external account/network requests before the action. Permissions are requested at the moment they are needed and can be denied, cancelled, revisited or revoked.
- Loading and progress are announced from real operation state. Success requires a returned success result. Errors identify an actionable next step without exposing credentials, source URLs or tokens.
- Welcome's accessibility entry remains reachable before any theme or viewing-mode decision. Settings remain revisitable after onboarding.

## Asset separation and implementation annotations

- [`welcome-environment.png`](onboarding-phase3/assets/welcome-environment.png) is decorative generated living-room background art only. Use it as an image layer with an adaptive scrim; never as a full-screen UI mockup or catalogue image.
- Text, buttons, focus states, icons, navigation and progress are separate SVG/UI elements. The 78 SVG files are composition references; the 78 PNGs are rendered review evidence. Neither is intended to be shipped as the application screen.
- The mockups reference the genuine `public/favicon.svg` and the installed Tabler icon library. Do not replace existing provider marks, ratings, or product identity assets with generated approximations.
- No generated sample poster, title artwork or promotional catalogue content is included. Any future catalogue art requires the normal provenance, rights, matching, cache and owner-approval rules.
- Rebuild the eventual UI from shared React design-system components and existing configuration services. Do not set a generated mockup as a background, duplicate service registries, or hardcode provider/auth flows in a screen component.
- Keep file/source addresses, credentials, tokens and server responses out of screenshots, logs and status strings. Mock addresses use `.example` and are not submitted.

## Chat 1 coordination report

The current Chat 1 work is visible in the shared tree and documented in [Unified Programme Baseline](UNIFIED-PROGRAMME-BASELINE.md), [Information Integrity Remediation](INFO-INTEGRITY-REMEDIATION.md), and [Visual Craftsmanship Recovery Plan](VISUAL-CRAFTSMANSHIP-RECOVERY-PLAN.md). It owns the working-tree changes for KUI-AUD-001, KUI-AUD-002 and KUI-AUD-008. This phase did not overwrite, stage, commit, or claim those edits.

Integration contracts to preserve:

- Keep sample provenance and sample progress separate from personal history and outbound sync. Do not present a sample episode as playable without a source.
- Do not offer Watch/Resume/Play on an item without a real source. Distinguish scheduled programme from currently playing content.
- Browser storage capacity remains unavailable unless a real platform measurement exists.
- Preserve existing profile-scoped storage and the secure parental PIN hash/lockout behavior. Clarify feature-level profile scope before exposing sharing claims.
- Use existing preference, source, guide, server, provider and settings stores. Easy and Advanced Setup must route to the same services.
- Keep provider availability and hardware detection with owning packages. Phase 3 does not define new connector APIs or infer success from a UI selection.

KUI-AUD-005 (historic setup progress clipping) remains associated with Stage 06B; the current mockups address accessible full-name progress and responsive reflow as design intent. Production acceptance still needs mounted UI evidence at compact widths and actual focus/reader testing.

## Dependencies on Packages 04-08

| Package | Required contract before implementation |
|---|---|
| 04: Providers, media identity, metadata, artwork, caches, library and sources | Stable provider/source APIs and capability maturity; library scan/import states; source identity and provenance; scope, cancellation and refresh behavior; no duplicate registries or credentials. |
| 05: Audio, speakers, video and display studios | Capability report schema separating detected, selected, applied, effective and observed output; unavailable reasons; safe preview, calibration and rollback behavior. Onboarding only links to verified shared studios. |
| 06: Devices, voice, external agents and connected services | Identity, consent and explicit scopes; pairing, cancellation, revocation and reconnection; no active affordance before provider/API/owner approval. |
| 07: Android, TV Box, Fire TV and input | Tested route support, physical remote/gamepad focus graph, back semantics, pairing return flow, safe areas, virtual keyboard and real-device capture. |
| 08: Accessibility, localization, performance, security and acceptance | Screen-reader names/order, keyboard/touch/remote parity, large-text/localization reflow, reduced-motion/transparency/forced-colors behavior, bounded work, secret handling, recovery and independent evidence. |

Package 01 and 02 are also prerequisites for shared setup controls, shell transitions, source-aware sample behavior and playback honesty. Feature-specific onboarding stays with the owning media stage and can be linked from this workspace rather than reimplemented here.

## Unresolved owner decisions

1. Approve the expanded Adaptive Hybrid gallery, or request another visual pass before production design begins.
2. Decide whether Easy Setup's first question remains setup mode or whether media interests should appear immediately after the welcome.
3. Confirm which existing connectors may be offered in Easy Setup after live capability and scope verification: media servers, Trakt, metadata, OPDS, podcast feeds, radio, and subtitle services.
4. Decide whether sample content is offered on the welcome screen, kept as a destination after setup, or both, using Chat 1's sample provenance and playback rules.
5. Confirm profile choice timing and whether parental controls are an optional post-profile step or part of the household branch.
6. Confirm backup merge/replace semantics and which settings/preferences/source records a backup can include before the restore screen is implemented.
7. Confirm the first supported physical TV/remote target and whether QR/quick-connect pairing is in scope for its provider.
8. Approve any future voice, AI-agent, cloud, smart-home or connected-entertainment entry points only after service, consent, identity, revocation and ownership contracts exist.
9. Keep palette/default-theme selection outside this phase; Spatial Glass remains subject to the separate owner appearance review.

## Phased implementation roadmap

| Phase | Work | Exit evidence |
|---|---|---|
| 0. Owner review | Review this gallery, confirm unresolved choices, and select which surfaces enter the first implementation package | Written scope and decisions; no production changes yet |
| 1. Contracts and shared primitives | Confirm route ownership, shared component APIs, preference keys, source/server/provider/hardware state contracts, profile scope and test fixtures with Packages 01 and 04-08 | Approved contracts and state truth table; security and data boundaries reviewed |
| 2. Welcome and setup navigation | Implement welcome/accessibility entry, Easy/Advanced choice, branch routing, resume/defer and focus behavior using existing shared controls | Browser and target-device captures for mouse, keyboard, touch, screen reader and TV focus; compact and large text states |
| 3. Easy Setup essentials | Implement interests, Add Media, classification, verified server/TV source paths, and read-only review; only show available branches | Empty/loading/success/failure/cancel/defer states backed by actual services; no sample/playback/connectivity claims without evidence |
| 4. Advanced workspace | Implement independently revisitable task groups, real section status, save-and-leave, contextual help, and shared destination routing | Status/source-of-truth audit; no fake global completion meter; route and focus restoration evidence |
| 5. Conditional branches | Add integrations, profiles, privacy, backup/restore, devices, hardware and family-specific sources with their owning packages | Provider/platform-specific acceptance, consent/revocation, restore safety, real capability readback and recoverability |
| 6. Acceptance and rollout | Complete accessibility, localization, responsive, physical TV/mobile, performance, security and visual verification; independent review | State/route/device evidence, regression checks, known unsupported cases, independent stage decision |

Implement in small authorized packages. This Phase 3 brief authorizes design exploration and documentation only; production UI work requires the gallery review and the project's normal owner approval.

## Release-artifact fixture investigation

The apparent `[RELEASE VERIFY FAILED]` messages came from expected negative-case child-process fixtures in `src/lib/release-pipeline.test.ts`. The targeted suite passed **9/9 tests**, and the full frontend suite passed **1,510 tests** (197 files). The fixture deliberately feeds invalid artifacts to verify rejection; its error-shaped output is asserted behavior, not evidence of a failed publish. No release script, hook, test, or failure output was changed or hidden. The test run does not certify a release artifact or native build.

## Applied guidance and limits

Applied Product Design's routing and ideation guidance, the repository's Spatial Glass standards, Phase 2 architecture, and the active Ponytail instructions. The mandatory Skill-Manager endpoint reported `Unsupported skill registry version`, so no trusted Skill-Manager IDs could be loaded. The Antislop skill files were unavailable at the instructed paths. `/impeccable init` was skipped as requested.

No production UI, routes, assets, tests, providers, or service state were changed. No external action was taken. Physical TV/mobile devices, platform APIs, and the real application runtime were not exercised; all images are static design compositions and need implementation and device verification before any support or behavior claim.
