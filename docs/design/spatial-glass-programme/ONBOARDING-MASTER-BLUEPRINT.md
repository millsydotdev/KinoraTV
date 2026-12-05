# Kinora onboarding master blueprint

**Programme:** Spatial Glass, Stage 06B, Package 01
**Product version:** 0.6.2
**Repository:** `v0.6.2` at `e870c99042ea1b8343f36d7253ac735312bb5596` (matches `origin/v0.6.2` on 2026-12-05)
**Status:** Discovery and experience architecture proposal. No production redesign or owner acceptance is claimed.

## Purpose

Replace the fixed, television-first first-run wizard with an optional, resumable setup that helps each household get one useful part of Kinora working, then reveals additional setup only when it matches the user's interests and supported capabilities.

This blueprint records the current source-level baseline, the recommended experience structure, and the engineering questions that must be resolved before detailed visual design or implementation. It is the first Stage 06B / Package 01 deliverable, not approval to start implementation.

## Evidence and confidence

This review inspected the current branch source and the linked programme records. “Implemented” below means a code path or screen exists. It does not mean the workflow has been exercised on every platform or against real hardware and services. Runtime and physical-device verification remains the responsibility of later acceptance work.

Before this document was added, the checked-out branch was clean at the commit above. The brief's prior SHA (`7b1773a...`) is not the current branch tip. `git ls-remote` confirms that the current `origin/v0.6.2` tip matches the source inspected here.

## Executive recommendation

Make onboarding **outcome-led and opt-in**. Start with what the person wants to do and what they already have. Build a short path to one working experience, with clear ways to skip, pause, return, or add another media family later. Keep connection, import, restore, and permission operations explicit and honest.

Use one shared setup framework with five entry paths:

1. **Easy Setup:** a short, adaptive route for the chosen activities.
2. **Advanced Setup:** a searchable setup index and task-based configuration groups, with the same underlying settings and connectors as the rest of Kinora.
3. **Restore:** inspect an encrypted backup before applying it, explain device-bound items, then restore with a recoverable outcome.
4. **Explore samples:** enter a clearly marked demonstration environment that cannot be mistaken for the user's personal collection.
5. **Set up later:** enter Kinora without having to invent a source or finish a wizard.

After the entry choice, the shared spine is: **intent → existing setup or sources → relevant preferences → optional connections → review → prepare selected work → usable destination**. Most branches should take only the steps they need. A Live TV-only setup should not ask about books, audio hardware, or metadata accounts. A reading-only setup should not ask about playlists or programme guides.

The success measure is not a completed checklist. It is whether the user reaches a truthful next action for the experience they chose, with setup state saved and no unintended data changes.

## Product baseline from the repository

| Area | Current evidence | Onboarding implication |
|---|---|---|
| First run | `/setup` is a fixed Welcome → Channels → Guide → Artwork → Finish flow in `src/screens/Setup.tsx`. It offers appearance and desktop/TV mode, adds a playlist/source index, an XMLTV guide, and artwork preferences. | Reuse working actions, but replace the information architecture and success model. The current welcome offers “Add channels”, full Add Source (which exits setup), or sample content. It does not offer the four requested paths. |
| Setup state | `kinora.setup.v1` stores a single `done` flag and step. `setupDone` is also inferred from playlist, guide, Xtream source, or connected-client presence in `src/state/store.tsx`. Settings can restart setup. | Make completion explicit and independent of whether a source exists. Persist path, checkpoint, branch choices, operation status, and explicit completion/dismissal separately from user media data. Decide how setup progress relates to profiles. |
| Home and samples | Demo mode is opt-in and only becomes active when no playlist or Xtream sources are present. UI labels sample content. | Preserve opt-in disclosure. Define a safe route for exploring samples after a user has real sources, without mixing sample items into personal libraries, history, search, or backups by accident. |
| TV sources | M3U/M3U8, XMLTV, user-supplied source indexes, Xtream and Stalker paths exist. Playlist/guide ingestion, guarded fetch, saved source handling, and HLS/DASH/direct/MPEG-TS playback paths are present in Rust. Stream URLs remain behind the native proxy. | Source onboarding can be useful today, but should explain provider compatibility, credentials, guide matching, network contact, and platform limitations in context. Do not promise playback just because parsing succeeds. |
| Local media | `src/state/localMedia.tsx`, `LocalMediaTab.tsx`, and `src-tauri/src/local_media.rs` implement local Movies and TV libraries, recursive indexing, sidecar artwork, storage summary, and scan/change handling. A library is created from one selected root at a time. The native folder picker is not implemented for Android per `docs/ANDROID-APPS-PLAN.md`. | Offer only movie and TV library setup in the current supported path. Do not expose music, photo, or audiobook folders as if they were indexed libraries. Multiple roots, rescans, duplicate handling, and storage disconnection need explicit design and verification. |
| Media servers | Plex, Jellyfin, and Emby adapters and a server-management modal are present under `src/lib/mediaServer/` and `src/components/MediaServerModal.tsx`. Credentials have vault and session-only handling. | Reuse the connector and token handling. Verify each service's auth, library discovery, playback, refresh, and failure behavior before calling a server “connected”. |
| Books and podcasts | Books can open EPUB/PDF/text/Markdown/HTML files, save reading progress and bookmarks, and browse OPDS. Podcasts can subscribe to RSS/Atom and import/export OPML, cache episodes, and track playback progress. Their storage keys are currently browser-local; podcast and reader preference keys are not profile-scoped. | These are meaningful activities for interest selection, but household isolation and portable backup behavior must be resolved before onboarding treats them as profile-owned data. |
| Music, radio, audiobooks, specialist hubs | Routes exist for Music, Radio, Audiobooks, News, Sports, Education, Culture, Gaming, Language, Archives, Nature/Science, and Documentaries. Several use `MediaCategoryPage` and curated/discovery resources. Radio supports a custom stream and playback state. These screens do not establish personal local-library indexing for those media families. | Label current discovery/browse behavior accurately. Do not imply a personal music, audiobook, photo, archive, or education library exists until indexing, identity, playback/reading, persistence, and controls are implemented and verified. |
| Metadata and artwork | Metadata providers include TMDb, TVmaze, TVDB, and OpenSubtitles-related configuration; credentials are stored through the Rust vault in native builds. Artwork settings and cache management exist. Remote lookups disclose queries to providers. | Make enrichment optional and explain which data is sent to which provider before enabling it. Default to source/local metadata where appropriate. Do not make a paid or account-backed provider a setup requirement. |
| Accounts and identity | Local household profiles and parental PINs exist. Trakt is an optional third-party account integration. The inspected app routes and native services do not reveal a Kinora cloud identity or mandatory Kinora sign-in. | Welcome can say no Kinora account is required, scoped to this verified architecture. Distinguish local profiles, third-party logins, and LAN device pairing. |
| Backup and migration | Settings offers JSON export/import and password-protected AES-GCM `.kinorabackup` export/restore. The payload schema includes sources, local-library records, media-server data, podcast state, reading progress, and other state. | Restore is a first-class entry path, not a source step. Show a backup inspection summary, version, counts, compatibility and replace/merge behavior before apply. Verify which credentials and local paths are excluded, portable, or require reconnection. No migration connectors for other media apps were established in this review. |
| Profiles and safety | Profiles, Kids Mode, profile-isolated personal media, and hashed parental PINs exist. The exact isolation coverage differs by data family. | Profile creation and parental setup must remain optional. Explain what is shared versus profile-specific, and validate every store's scope before claiming household isolation. |
| Audio and video controls | The player has a Web Audio DSP path (EQ, dialogue boost, night mode, gain, loudness and delay) when supported by its media element. Settings' Audio section currently exposes preferred language. No verified speaker layout, AVR routing, bitstream, room calibration, or device-level output measurement was found. Video/display studios are future programme work. | Keep advanced audio/display setup conditional and capability-based. Separate software DSP from hardware output and actual decoded/output format. Do not ask for calibration without a measured, supported path. |
| Casting, devices, remotes, voice, agents | Google Cast/DLNA and Kinora server/client/remote code exists; the separate Android Kinora Remote app is present. The Android plan says debug APK launch was smoke-tested, but real-device pairing and TV control remain unverified. Voice and remote-agent backend/configuration pieces exist, with wider studios and end-to-end verification still open. | Offer device discovery only where the current platform supports it. Require explicit pairing and identity confirmation. Do not show voice or agent setup as ready across platforms. |
| Platforms and input | Desktop is the established app target. Tauri Android generation and Android Remote app exist; Android folder access and several desktop-only commands remain unsupported or unverified. Fire TV/TV Box work is future roadmap. Keyboard, directional navigation, controller settings, touch-responsive routes, and TV Box Mode preferences exist. | Resolve the target device and input method early, but treat “TV Box Mode” as a layout preference, not proof of Smart TV or Fire TV support. Use a truthful capability map per OS, hardware, and build. |

### Recorded defects in the current setup

The existing visual audit directly inspected Setup at 1440x900, 375x812, and 320x568. It records a centered plain-canvas form, a useful but clipped horizontal step list at 320px (the final “Finish” label is cut), and a surface treatment that does not establish the material identity used by the app shell. The wider repository audit tracks the narrow-width issue as **KUI-AUD-005**, mapped to Stage 06B. Preserve that identifier and its history through remediation; this blueprint does not close it.

The deeper product problem is its fixed TV flow and its TV-specific success screen. It asks about channels and EPG before establishing what the person wants to use Kinora for, and the completion recap counts playlists, channels, guides, and artwork rather than the chosen media outcome. The welcome has useful privacy and playback disclosures, but presents them as several limitation-led paragraphs before the user has chosen a path. “Open full Add Source” exits setup and marks it finished. No accessibility choice is offered on the first screen. These are information-architecture and task-design defects; a new material treatment alone will not solve them.

Carry forward the sample-truth findings in `INFORMATION-ARCHITECTURE-AUDIT.md` and `SCREEN-BY-SCREEN-VISUAL-AUDIT.md`: some sample watch progress, resume/watch actions, and storage figures can read as real user state. Keep those existing audit IDs and Package 02 ownership where assigned. The onboarding redesign should establish sample provenance at entry and preserve it at each destination, while the owning package resolves the underlying screen behavior.

### Source-document inconsistencies to carry forward

Some existing overview material is stale relative to the current source. For example, `docs/release/platform-support-matrix.md` describes HLS-only playback, while the current app and the supplied project guidance include DASH and direct/MPEG-TS paths. Treat code plus current guarded native behavior as the primary evidence, and reconcile stale support claims during the capability-inventory work. Likewise, the Spatial Glass roadmap records implementation but explicitly leaves broad visual, interaction, Android, hardware, and independent review open.

## Users and setup jobs

These are working design personas, not demographic claims. A later persona document can validate them against the owner's priorities.

| User | Job to complete | Setup must avoid |
|---|---|---|
| Quick-start viewer | Connect one supported source, choose a familiar viewing style, and reach something usable. | Protocol jargon, unrelated media types, and a false success state. |
| Existing-server household | Find a Plex/Jellyfin/Emby server, authenticate deliberately, choose libraries, and confirm access. | Treating discovery as trust, silently storing credentials, or suggesting every remote library can play on every device. |
| Personal-library collector | Add movie/TV roots, understand scan behavior, review what was found, and correct bad matches. | Starting an opaque scan, crawling outside selected roots, or converting possible filename matches into asserted facts. |
| Television enthusiast | Add playlists/providers and guides, inspect matching, and choose how often sources refresh. | Hardcoded provider claims, fetching streams during setup, or exposing credential-bearing URLs. |
| Reader/audio listener | Add podcasts or books, connect an OPDS catalogue, or explore supported audio destinations. | Making them configure Live TV or calling discovery hubs personal libraries. |
| Household organizer | Create profiles, choose a shared/default profile, and decide whether to enable Kids Mode/PIN protection. | Forcing family setup on a single user or implying all data is already profile-isolated. |
| Migrating or restoring user | Inspect a backup/import, understand scope and compatibility, then apply or cancel safely. | Overwriting state before the user sees a summary or implying cloud sync. |
| Remote/TV user | Choose an input style, pair a trusted companion if available, and reach readable controls. | Desktop-only instructions, mouse-only controls, or unverified device discovery. |

## Proposed experience architecture

### Entry screen

The welcome screen should communicate Kinora as a place to bring together supported personal media, television sources, and optional services. It should show a product preview that reflects real app surfaces, with clearly marked sample content. A short privacy line should say that no Kinora account is needed; detailed network and provider disclosures belong beside the relevant connection action.

Keep version/build details quiet in a secondary location. Offer keyboard, touch, and directional focus immediately, with readable text, contrast, reduced-motion and larger-text access available before the first configuration decision. These controls must use existing preference infrastructure where it applies; new controls must have tested runtime effect.

Present five distinct actions: Easy Setup, Advanced Setup, Restore, Explore samples, and Set up later. “Set up later” leaves onboarding available from Settings and must not create a success claim. Sample mode must be explicit, persistent, and visually marked at both item and collection level.

### Shared setup spine

1. **Intent:** choose desired activities from only the currently meaningful list. Mark unavailable activities as “learn more” or future capability, never as configurable options.
2. **Starting point:** use local folders, media servers, TV sources, podcasts, books/OPDS, restore, or samples as relevant. Offer “I will do this later” for every optional branch.
3. **Connection and preview:** explain what Kinora will contact or read, ask for only the needed permission, then show genuine progress and a safe summary. Cancel or failure returns to a recoverable state.
4. **Preferences:** suggest defaults for appearance, accessibility, region, metadata, artwork, and navigation only when the choice matters to selected activities. Advanced controls are progressive disclosure, not a second wizard.
5. **Review:** show selected activities, added connections, pending work, skipped steps, and items requiring later attention. Each row links to its setting.
6. **Preparation:** run only user-selected scans/imports. Report real counts or stages from the operation. Never show invented percentages or claim playback, matching, or hardware output was verified when it was not.
7. **Handoff:** open the destination best matching the chosen job, such as Home, Films, Live TV, Books, or Podcasts. Completion is a clear explicit user action, independent of having added a source.

### Easy Setup

Easy Setup should ask the smallest set of questions needed to configure one chosen experience:

- Choose a viewing/input context only if it changes actual layout and navigation.
- Choose appearance and essential accessibility preferences with immediate preview.
- Choose one or more activities, then show only relevant configuration branches.
- Add supported sources or files with clear “what happens next” descriptions.
- Use recommended metadata/artwork defaults with a plain explanation of network lookups.
- Review and perform selected preparation, then open the relevant destination.

The flow is not a fixed number of screens. Its progress indicator should reflect the user's selected branches and permit back, skip, pause, and resume. Do not require language, profile, source, account, metadata, or hardware setup to continue unless that branch genuinely depends on it.

### Advanced Setup

Advanced Setup should be a task index grouped by outcome, not a long linear protocol form. Proposed groups: Experience and accessibility; Libraries and folders; TV and guides; Servers and accounts; Books and podcasts; Metadata and artwork; Household and safety; Devices and input; Storage and background work; Backup and restore. Each task opens the existing connector/settings surface or a purpose-built flow. A completion summary links to tasks left unfinished.

Reuse service boundaries. Do not build a second source store, profile store, provider manager, backup format, or preference schema just for setup. If an existing surface cannot answer basic setup questions, improve that surface as part of the approved stage rather than duplicating its state.

### Restore and migration

Restore is a separate entry path. Before applying, inspect the selected file locally and show app/version, export time, data categories and counts, compatibility, and any missing or device-bound items. Explain whether current state will be replaced, merged, or selectively restored based on actual restore semantics. Keep the original backup untouched and allow cancellation before mutation. After restore, verify completion and list reconnection actions such as selecting moved local folders or reauthorizing a service.

Migration from Plex/Jellyfin/Emby, Kodi, other IPTV apps, music services, or ebook managers is a proposed capability, not evidenced as an implemented import workflow here. Prefer well-understood formats such as OPML and a documented Kinora backup before adding provider-specific migrations. Every migration needs a preview, collision policy, reversible apply or backup, and source attribution.

### Media organization

Do not make onboarding pretend that all media types share one library engine. Use a media-family capability registry as a design artifact first: each family needs a source type, parser/indexer, identity model, metadata/artwork provenance, playback or reader, persistence scope, platform coverage, permissions, and observable verification before it is offered as an active setup branch.

For current Movies/TV folders, the flow should select one or more user-approved roots, name/classify the library, describe scan scope and auto-scan behavior, show supported formats, and offer a preview/review before relying on matches. A scan stays bounded to selected roots. Missing drives and unreadable roots remain visible and recoverable. Do not suggest scanning a whole disk by default.

Treat playlists and guides as sensitive connection records. Keep addresses and tokens out of rendered labels, logs, screenshots, and exported plain text. Preview counts and safe host labels only. Never probe stream URLs or fetch arbitrary links embedded in XMLTV. Keep the current Rust guarded-fetch path as the network boundary.

## Persistence and completion model

Replace inferred completion with an explicit onboarding record. Proposed fields: schema/version, campaign version, entry path, current checkpoint, chosen activity branches, optional operation references/statuses, explicit completion or dismissal, and timestamps. Store only the minimum setup-specific state; source records, library data, credentials, and preferences continue to belong to their established stores.

Required behavior:

- Resume after restart at the last safe checkpoint; in-flight work is reloaded from its real operation state, not presented as successful.
- Back, skip, later, failure, and cancellation preserve existing user data.
- Reopening setup offers “review or change setup” and never silently reimports sources or repeats an expensive scan.
- A source being present does not imply onboarding was completed. A user can finish without any sources.
- Profile selection and setup-state scope must be explicit. The current setup flag is global while several personal stores are profile-scoped and others are not. Do not claim household isolation until the data map is complete.
- Restore and destructive actions require a pre-mutation summary, cancel path, and tested recovery.

## Permission and security boundaries

Request access at the point of use: folder selection before indexing, account authorization before API access, microphone permission only after an explicit voice action, and trusted-device confirmation before pairing. Discovery is not authorization. No automatic LAN scan, remote index fetch, source fetch, metadata enrichment, microphone capture, or account connection on first launch.

For every remote service, identify the destination, data sent, credential storage, refresh/revocation behavior, and offline behavior. Keep credentials in native secure storage when available; the browser preview must describe its weaker/session-only limits accurately. Preserve existing Rust fetch validation, playback proxy, profile isolation, and encrypted backup controls.

## Further opportunities not called out in the brief

1. **A “first useful result” goal:** after each branch, offer a direct next action such as opening a playable title, a guide schedule, a book, or a podcast episode. This is a clearer success signal than counting configured sources.
2. **Progressive capability discovery:** ask “Where is your media?” and branch to a supported path, while showing future/unsupported paths as discoverable information instead of inert controls.
3. **Source health center:** keep test/refresh/playback health separate. Show last successful refresh, current authorization, guide-match coverage, and actionable recovery without background stream probing.
4. **Data-scope ledger:** make shared, profile-specific, device-specific, and portable data visible in restore and profile setup. This also exposes current unscoped podcast/reader state for an explicit product decision.
5. **Safe scan preview:** estimate what will be read, classify only supported media, show ambiguous/duplicate matches, and let the user correct them before indexing becomes relied upon. This depends on real indexer support.
6. **Setup as a revisitable checklist:** settings and background tasks can point to unfinished jobs without forcing a restart of the entire wizard.
7. **Offline-first route:** allow appearance, input, accessibility, local files where platform permissions permit, and sample exploration without network. Defer online providers and explain why.
8. **Trust-aware pairing:** show device identity, certificate fingerprint, requested scopes, and revocation controls in the same setup branch; do not treat a QR scan as blanket trust.
9. **A capability contract shared by setup and Settings:** each visible option should state availability, platform, permission, effective setting, and a way to verify its effect. This reduces future “saved but inactive” controls.

## Design and engineering gates

1. **Discovery closeout:** complete the focused capability inventory and current-experience audit, reconcile source/docs drift, and record evidence grade and platform for each claim.
2. **Experience architecture review:** approve the entry paths, conditional flow, setup-state scope, restore semantics, profile ownership, and security model.
3. **Visual exploration:** produce genuinely different composition and information-architecture directions for desktop, mobile, and television. Do not treat palette changes as separate directions. Select one direction with the owner before high-fidelity designs.
4. **High-fidelity design:** cover every active branch, error/retry/cancel state, permission boundary, empty state, and remote/touch/keyboard input state. Unsupported features remain informational.
5. **Engineering plan:** map each approved step to an existing service or a named dependency, storage migration, command, permission, platform limit, and verification case.
6. **Implementation:** begin only after the owner approves the architecture and visual direction, consistent with the Spatial Glass programme's stage gates.

The design review step also requires an owner choice on `/impeccable init` and visitor mode. The owner has currently chosen **Skip init for now**. This does not block repository discovery or the written blueprint; ask again only if visual exploration begins later and the owner has not changed that preference.

## Immediate decisions for the next design pass

- Whether setup completion is installation-scoped, profile-scoped, or split into an installation welcome plus profile-specific preferences.
- Whether restore defaults to replace, merge, or a user-selected import after an inspection screen.
- Which existing audio, media-server, casting, voice, and external-agent flows are approved to appear in Easy Setup after current behavior is verified.
- Whether sample mode can coexist visibly with personal sources or should be a separate preview workspace.
- Which devices are in the v0.6.2 design evidence target: desktop, Android phone/tablet, Android TV/box, or remote-controller layouts. Android and TV support must remain evidence-qualified.

## Next deliverables

Keep the requested programme maintainable by consolidating related material into linked documents rather than producing 30 thin files. The next useful set is:

- Current experience and defect audit.
- Repository capability inventory plus machine-readable capability matrix.
- Personas and conditional journey architecture, including Easy Setup, Advanced Setup, restore/migration, and permission model.
- Data/persistence, source connection, and media-library engineering architecture.
- Audio/display/device capability study and verification matrix.
- Approved visual directions, high-fidelity gallery, and responsive evidence.
- Implementation roadmap and acceptance criteria, updated only after the preceding decisions.

The Spatial Glass roadmap already registers Stage 06B in Package 01. This blueprint is indexed there for follow-up; it does not change the version, authorize other packages, or claim independent acceptance.

## Repository references

- [Setup screen](../../../src/screens/Setup.tsx) and [setup styles](../../../src/screens/Setup.css)
- [Setup persistence and application routing](../../../src/state/store.tsx) and [app routes](../../../src/App.tsx)
- [Local media state](../../../src/state/localMedia.tsx), [Local Media settings](../../../src/screens/LocalMediaTab.tsx), and [Rust indexer](../../../src-tauri/src/local_media.rs)
- [Settings](../../../src/screens/Settings.tsx), [profiles](../../../src/state/profiles.tsx), [encrypted backup schema](../../../src/lib/encryptedBackup.ts), [media-server manager](../../../src/lib/mediaServer/manager.ts), and [audio DSP](../../../src/lib/audioEnhancer.ts)
- [Kinora Remote Android app](../../../apps/kinora-remote/README.md) and [native remote server](../../../src-tauri/src/remote_server.rs)
- [Spatial Glass roadmap](PROGRAMME-ROADMAP.md), [Package 01 report](PACKAGE-01-REPORT.md), [design standard](DESIGN-STANDARD.md), [defect register](DEFECT-REGISTER.md), and [review ledger](REVIEW-LEDGER.md)
- [Repository-wide design audit](REPOSITORY-WIDE-DESIGN-AUDIT.md), [information-architecture audit](INFORMATION-ARCHITECTURE-AUDIT.md), and [screen-by-screen visual audit](SCREEN-BY-SCREEN-VISUAL-AUDIT.md)
- [Android app plan](../../ANDROID-APPS-PLAN.md), [platform support matrix](../../release/platform-support-matrix.md), and [privacy architecture](../../PRIVACY.md)
