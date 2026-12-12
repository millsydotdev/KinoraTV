# Kinora onboarding Phase 2: Experience architecture

**Programme:** Spatial Glass, Stage 06B, Package 01

**Product version:** 0.6.2

**Design status:** Review proposal. No production UI or native configuration engine is authorized.
**Source baseline:** `v0.6.2` at `e870c99042ea1b8343f36d7253ac735312bb5596`; the Phase 1 documentation commit is `c07bd2903a4d18e07b85e071085ee0548ec3b5f3`.

This document turns the [master blueprint](ONBOARDING-MASTER-BLUEPRINT.md) into conditional user journeys, a shared setup model, a screen inventory, integration truth, dependencies, and owner decisions. It is a design proposal, not a statement that every planned path is currently supported.

## Experience architecture

### Core model

Kinora has no mandatory account. The app has local household profiles and optional third-party connections, but those are separate concepts. A person can skip setup, explore labeled samples, or configure one working experience without selecting other media families.

Use one setup shell around the current settings and connector services. Easy Setup is a guided path through only the user's chosen activity branches. Advanced Setup is a task hub over the same services. Restore and sample exploration are separate entry flows. “Set up later” dismisses onboarding without marking configuration complete. Do not create a second source registry, profile store, credential manager, appearance system, or hardware engine for onboarding.

The shared flow is:

```mermaid
flowchart TD
  W[Welcome] -->|Easy Setup| I[Choose interests]
  W -->|Advanced Setup| A[Setup hub]
  W -->|Restore| R[Inspect backup]
  W -->|Explore samples| S[Sample environment]
  W -->|Set up later| H[Kinora Home]
  I --> P[Appearance and accessibility]
  P --> C{Selected activities}
  C -->|TV| TV[TV sources and optional guide]
  C -->|Films or series| MV[Local folders or media server]
  C -->|Podcasts| PO[Podcast feed or OPML]
  C -->|Books| BK[Open a book or connect catalogue]
  C -->|Radio| AU[Supported audio destination]
  TV --> V[Review]
  MV --> V
  PO --> V
  BK --> V
  AU --> V
  V --> O[Prepare selected work]
  O --> D[Open the chosen destination]
  A --> V
  R --> V
```

This is a branching map, not a fixed wizard. Interests are optional and can be changed later. Selecting none leads to a short review and Home. If a capability is not implemented for this device, it is shown as information with an explanation and a later route, not as a selectable configuration task.

### Easy Setup groups

| Group | User decision | Default and skip behavior | Branches |
|---|---|---|---|
| 1. Welcome and context | Choose Easy Setup, Advanced Setup, Restore, samples, or later. Optionally state the main goal. | No service, account, discovery, or permission is contacted. Keep build information secondary. | Restore and samples leave the configuration path. |
| 2. Personalise | Keep the current appearance and input behavior, or change appearance, text size, motion, contrast, captions, and focus preferences where supported. | Use the current profile/system preference. Honor OS reduced-motion settings. Every choice can be skipped. | Desktop, touch, remote/gamepad composition. Platform capability controls availability. |
| 3. Interests | Choose Live TV, Films and Series, Radio, Podcasts, and Books. | No selection is required. The list describes actual experiences available on this device; future families are labeled as planned. | Selects only the relevant connection branches. |
| 4. Connect and organise | Connect one or more supported sources for chosen interests. | All optional. No discovery starts automatically. Source addresses and credentials are never echoed into labels or screenshots. | Local media, server, playlist/provider, podcast, book file/catalogue. |
| 5. Review and enter | Confirm settings and selected preparation. | No source is required to finish or leave setup. Do not start scans/imports the user skipped. | Review links to edit; completion opens the most relevant destination. |

Easy Setup should use recommended defaults only where the current behavior is known and effective. “Recommended” must say what it changes. Technical terms such as M3U, XMLTV, OPDS, API key, and codec appear only inside the relevant advanced or connection context.

### Advanced Setup hub

Advanced Setup is a task dashboard, not a second sequential wizard. It contains task groups, completion state, dependencies, and the reason a section is unavailable. Selecting a task opens the existing Settings group, connector, or approved setup subflow. A compact review remains available across tasks.

| Section | Current owner | Dependencies | Shown in Easy Setup when |
|---|---|---|---|
| Personalisation and accessibility | `Settings.tsx`, appearance/geometry/motion preferences | Shared Stage 01-03 design system; OS capability | User selects Personalise or an accessibility shortcut. |
| Household and profiles | `state/profiles.tsx`, Settings Profiles | Data-scope audit across every profile store | User indicates a household or asks for a child profile. |
| Local libraries | Local Media screen/state/Rust indexer | Folder permission, supported media classification, storage available | User selects Films and Series. |
| TV sources and guides | Sources, Rust playlist and XMLTV services | Tauri native fetch, connection consent, optional guide match | User selects Live TV. |
| Servers and integrations | Existing connectors and Settings | Provider auth, credential vault, platform, network | User selects a server or service branch. |
| Metadata and artwork | `data/metadataProviders.ts`, Artwork Manager | Provider credentials, disclosure, rights and licensing | User selects enrichment or existing media requires it. |
| Playback | Player and stream managers | Actual source and platform format support | Only after a real source needs a playback preference. |
| Audio and speakers | Player DSP and future Package 05 studios | Device-reported output, native control, calibrated test path | Only when a platform reports the control is implemented. |
| Video and displays | Future Package 05 studios | Display/decoder telemetry and native controls | Only when the display path is implemented on this device. |
| Devices and input | Casting, Kinora server/remote, controller settings | Discovery, trusted identity, platform support | User requests a supported pairing or input check. |
| Storage and background work | Local Media, DVR, downloads and task center | Real filesystem quota and operation lifecycle | A selected scan, recording, or download needs a destination. |
| Privacy and backup | Privacy and Data settings, encrypted backup | Backup schema, data-scope contract, credential boundaries | Restore or a selected network integration requires it. |

#### Section states

- **Not started:** no action has been taken.
- **Recommended:** relevant to the chosen activity, with an explicit reason. It does not block setup.
- **Configured:** the setting is saved and its effective behavior has been checked at the owning surface.
- **Optional:** available but not needed for the selected goal.
- **Needs attention:** a real operation failed, expired, or lost access. State the repair action.
- **Unavailable on this device:** the capability is not implemented or cannot be verified on this platform. Explain the difference between unsupported and untested.

“Configured” is not inferred from a stored preference alone. A connection is configured only after a real connection succeeds. A library is configured only after a user-selected root is readable and the selected scan finishes or is explicitly deferred.

## Representative user journeys

The entry choices remain available to every persona. A journey starts from Easy Setup unless the person chooses Advanced Setup or Restore. “Defaults” are conservative and reversible; they do not fetch, scan, pair, or authorize without an explicit action.

| Persona and entry | Required decisions and configuration | Optional defaults and connections | Likely failure and recovery | Completion and destination |
|---|---|---|---|---|
| Beginner who wants Live TV | Choose Live TV; add a playlist/provider source; inspect import result. A guide is not required. | Keep default appearance, time format, and refresh schedule. Add XMLTV only if wanted. No provider is selected for the user. | Invalid or inaccessible source: show safe host label, actual error class, retry/edit/remove. If parsing succeeds but playback is unverified, label that state. | Explicitly finish with channels imported or defer source; enter Live TV or Home. |
| Local movies and TV | Choose Films and Series; select the Movies or TV classification and one folder. | Name from folder only as a suggestion; use existing scan defaults; sidecar/local artwork before optional enrichment. | Permission denied, missing drive, unreadable/large tree, or ambiguous names: preserve root, pause/cancel where supported, rescan after reconnect. | Complete after a real scan or choose later; enter Movies or Series. |
| NAS with several libraries | Choose Films and Series; choose how the NAS is made available. | If OS mounts a share as a local path, use the local folder picker. Or connect a supported Plex/Jellyfin/Emby server. Add each root/library explicitly. | Native scanner does not establish direct SMB/NFS or NAS discovery support. If no mounted path/server exists, explain that the direct share is unavailable and offer later setup. | One or more selected libraries are readable or clearly deferred; open Library. |
| Plex or Jellyfin user | Select server type or enter server address, authenticate, select visible libraries, confirm. | For Jellyfin, prefer a supported Quick Connect flow only after implementation/verification; otherwise use existing auth flow. No discovery without request. | Server unreachable, TLS/network issue, invalid credentials, server maintenance, expired token, unsupported item/codec: retry, edit URL, reauthenticate, or keep server disconnected. | The app has confirmed access and selected libraries; enter Movies/Series. |
| Music enthusiast | Select Music/Radio. Explain current experience boundaries before asking to connect. | Radio custom URL and current discovery resources are available. Spotify, Last.fm scrobbling, and local music-library indexing are proposals, not existing Kinora integrations. | Do not offer Spotify playback or music-folder indexing as available today. If an unimplemented service is selected, explain and preserve interest. | Open Radio or Music discovery only for supported behavior; otherwise finish with a saved interest and Home. |
| Podcast and audiobook listener | Choose Podcasts or Audiobooks. Podcast path supports an RSS/Atom URL or OPML import. | Feed refresh and queueing are optional. The current Audiobooks hub is discovery, not a personal audiobook library. | Invalid feed, unavailable network, or feed parse failure: keep subscription state unchanged, retry/remove. Do not fetch podcast media while previewing a feed. | Complete after successful subscription or defer; open Podcasts. Audiobookshelf is proposed and unavailable until engineered. |
| Reader with ebooks and catalogues | Choose Books; open local EPUB/PDF/text/Markdown/HTML or add an OPDS catalogue. | Sample book preview is clearly illustrative. Catalogue can be deferred. | Unsupported/corrupt file, unavailable catalogue, or incompatible acquisition format: retain file/catalogue and show supported next step. | Open Books/Reader after a real local book is loaded or catalogue is reachable; otherwise Books with an empty state. |
| Family and parental controls | Create local profiles only if wanted; decide which profile starts active; optionally enable Kids Mode and set PIN. | Avatar/name are cosmetic; do not force schedules/curfews. PIN remains optional. | PIN confirmation failure, storage error, or profile-scope conflict: keep prior profile, explain recovery. Do not imply all data is isolated. | Profile exists and selected safety settings are stored; open profile picker/Home. |
| Home cinema enthusiast | Choose Playback/Audio only after a real output is detectable and feature is supported. | Existing player DSP is software processing. Use neutral defaults; keep actual device output unchanged. | No system audio-route/speaker detection or verified calibration: show “not available” and link to later Studio when implemented. Never play test tones without deliberate action. | Complete only the software controls that are present; enter Settings/Audio or the prior media destination. |
| Android or Fire TV user | Identify actual Tauri platform and input path; choose touch or remote navigation if implemented. | Directional controls can be explained and tested with one explicit action. | Android folder picker is not implemented in the current plan; Fire TV/TV Box remains future. Do not equate TV Box Mode with a supported TV app. | Enter only routes verified for that build; unavailable branches remain deferred. |
| Restoring Kinora | Select a backup, inspect counts/version/categories, choose an explicit apply behavior, confirm. | Export a safety copy of current state if replace behavior is offered and supported. | Wrong password, damaged/newer schema, unsupported version, path/token portability issue: cancel with current installation unchanged; offer reconnect steps. | Restore reports actual applied/skipped/failed items, then opens Review or Home. |
| Migrating from another media application | Select a format/source only if a real importer exists. Current generic backup, JSON, OPML, and OPDS paths are the plausible starting points. | Preserve originals; show mappings and collisions before apply. | No verified migrations from Plex/Jellyfin/Kodi/music apps found. Do not present speculative import buttons. | Finish only after explicit import succeeds; destination follows imported content. If no importer, save nothing and route to supported manual setup. |
| Accessibility needs | Set text size, contrast, motion, caption, focus, and input preferences from the first screen when effective on the platform. | Offer known presets only when their exact changes are listed and reversible. | If a capability is absent, state it and keep system-level preference behavior. Large text/reduced motion must not break progress/navigation. | User can read and operate every following step with chosen input; return to last task. |
| Wants to explore without connecting | Choose Explore samples. No source, network permission, account, scan, or background operation. | Use the current opt-in sample environment and label sample content/activity at point of display. | If a demo item suggests playback that has no stream, open a clearly named sample preview or show no playable source. Do not pollute real history/library. | Enter Home with sample state marked; provide a clear exit to personal mode. |

### Conditional dependencies

| Branch | Dependency | Blocks setup? | If unavailable |
|---|---|---:|---|
| TV guide | A playlist/provider channel set, then an XMLTV guide or hand matching | No | Finish TV setup without guide, show guide as optional and revisit in Sources. |
| Local media scan | User-selected accessible root and Movies/TV classification | Only that scan | Keep the library draft, let user retry or defer; other interests continue. |
| Metadata lookup | Provider selection and credentials where required | No | Keep local/source metadata; show enrichment unavailable without a key or network. |
| Household PIN | Profile selected and local PIN storage available | No | Continue without parental lock; explain unavailable safely. |
| Device pairing | Supported device plus verified identity/fingerprint and consent | No | Keep Kinora local; do not trust discovery alone. |
| Speaker/display configuration | Native capability report and verified effective output | No | Hide unsupported controls or link to an informational explanation. |
| Restore | Valid backup and compatibility inspection | Only restore path | Cancel without mutation; keep current Kinora data. |

### Current first-run journey readback

This readback supersedes implementation descriptions only where the named build or source supports the change. Keep the earlier proposals above as planning history. The six entries below are alternatives, not sequential wizard steps.

| Person | Entry and state | Conditional dependencies | Intended observable outcome | Recovery and evidence limit |
|---|---|---|---|---|
| Casual | On Welcome choose Easy TV or explicitly enter sample mode. | A live source needs a valid playlist; guide and artwork are optional. | Review shows ready, deferred and incomplete items; Home reflects the active profile. | Refused saves remain retryable, and sample content is separate. `c60bb2f`, `6614cce` and original 132 show the live route and summary, not external source availability. |
| Enthusiast | Choose Advanced to enter the structured Studio with a saved checklist. | Choose relevant sources and Appearance; delegated Settings are available without requiring every module. | Resume the active checkpoint and deliberately review before completing. | Interrupted requests remain reviewable and unsaved fields never persist as completed. `faf3ab76`, `dbec00da` and `9c2bb1bd` document bounded Studio and draft paths. Local Music indexing and native audiobook feed configuration are now implemented; real external-service acceptance is separate. |
| Returning or migrating | Open Setup from Settings or deliberately choose Restore on Welcome. | The encrypted route needs the user’s own backup and explicit section confirmation. | The intended result is a restored chosen profile, with owned preferences and media preserved; release notes are separate. | Cancel before restore and retry validation errors; Setup ownership of a restore is still tracked by original 129. Original 186 is separate, verified What's New behavior, not migration proof. |
| Household | Use the existing active profile or choose an optional local/child profile. | The owner has to deliberately configure any parental restrictions; profiles are not mandatory online accounts. | Setup checkpoints and Home shortcuts reflect the active profile. | Rejected storage or PIN changes must not silently overwrite another role. Original 132 is active-profile Home proof; full native account and vault acceptance is separate. |
| Remote-first | Choose the TV layout and use the high-level Welcome actions or Advanced Devices. | Pairing, permissions and device capability are optional and explicit. | The intended result is an available large-screen focus path without automatic pairing or playback. | In browser checks unsupported device or microphone paths say unavailable. Original 112 and the device scope at `438feb20` are layout and stored choice proof, not a physical remote test. |
| Constrained access | Start with the same alternatives and adjust appearance or accessibility when needed. | No source network action or optional glass effect is mandatory. | The setup remains navigable with compact focus targets, safe insets, reduced motion/transparency and a recoverable checkpoint. | Unavailable inputs can stay deferred; don't count them as active. Originals 088, 113 and 119 capture actual scoped browser behavior, not universal assistive-device coverage. |

## Unified Add Media design

Start from “Where is it?” and “What do you want to add?” rather than protocol. Show only source types that can satisfy the selected family. Explain the next operation before the user confirms it.

### Source paths and present capability

| User language | Existing Kinora path | Design and engineering treatment |
|---|---|---|
| A folder on this device or an external drive | Desktop folder picker and local movie/TV indexer. UI add operation currently accepts one root per action; Rust library model can hold multiple folders. | Ask permission through the native picker. Allow multiple roots after the UI supports adding them. Index only user-approved roots. Android picker is a known gap. |
| A NAS or network share | No direct NAS/SMB/NFS discovery or credential workflow was established. A server adapter exists for Plex/Jellyfin/Emby. | Offer “Connect a supported media server” or “Mount the share in your operating system, then choose its folder” where platform behavior is verified. Never imply NAS auto-discovery. |
| A media server | Plex/Jellyfin/Emby adapters and modal exist. | Identify server, authenticate through existing owner flow, select libraries, connection test, report reachable capabilities. Reuse credentials vault. |
| Television | M3U playlist, Xtream, Stalker portals, XMLTV guides, user-supplied source indexes. | Keep playlist/provider jargon behind the user-facing “TV provider or playlist” branch. No built-in providers. No stream-URL probing during import. |
| Podcast | RSS/Atom direct feed, OPML import/export. | Preview feed identity and episode count; feed URL is sensitive enough to keep out of logs/UI where tokenized. Ask before refresh/download. |
| Book file or catalogue | Local reader file types plus OPDS catalogue client. | Distinguish “Open a book” from “Connect a catalogue.” Do not call OPDS an account. Validate the catalogue and acquisition links through approved fetch paths. |
| Music or audiobook service | Discovery pages exist; no comprehensive local music/audiobook library indexer or external streaming account integration was verified. | Present as browse/discovery where available. Proposed server/account connectors remain “planned” until end-to-end playback, identity, permission and token behavior exist. |
| Direct media URL | Custom radio URL is present. Stream playback itself uses a guarded Rust proxy for supported media. | Keep this expert branch separate. Explain that source format and device can constrain playback. No DRM bypass. |
| Cloud drive | No cloud storage connector was found. | Future opportunity only. Requires provider OAuth, scoped access, token refresh/revocation, offline/cache policy, quota and security review. |

### Connection step pattern

1. Choose family and location. Keep location and content classification separate.
2. Explain access and data use. Say whether Kinora reads local files, contacts a host, or opens external account authorization.
3. Request the minimum access for the chosen action. No broad microphone, filesystem, or LAN permission at welcome.
4. Connect, import, or scan only after explicit confirmation. Display genuine pending status, actual counts, cancellation, and retry.
5. Preview results with provenance. Distinguish source-provided data, local sidecar metadata, provider enrichment, and sample data.
6. Confirm library name, roots, refresh/scan policy, metadata options, and duplicate handling. Do not modify or move original files.
7. Finish or defer. Preserve the connection draft if the user switches setup mode.

Automatic classification may suggest Movies or TV only when the chosen root structure supports it. It must show why the guess was made, provide manual correction, and avoid creating extra media-family destinations. Unsupported types are listed as skipped with an explanation, not silently reclassified.

## Accounts and integrations catalogue

Group by the task the connection serves. Each tile states purpose, current status, access type, data sent, required permission, platform availability, and whether it provides content, metadata, identity, playback, or list sync. Use provider marks only from approved assets and brand terms. Do not imply an account connection grants playback rights.

| Purpose and service | Repository status | Connection semantics | Onboarding disposition |
|---|---|---|---|
| TV: M3U/XMLTV, Xtream, Stalker | Existing source ingestion and saved-source paths. | User-provided source addresses; Rust guarded network path. No built-in providers. | Available for explicit source import; success means parsed/connected, not that every stream plays. |
| Personal servers: Plex, Jellyfin, Emby | Adapters, settings/modal, credential handling exist. | Server address and user/service token. Real-server/platform behavior must be verified. | Available with honest connection test and library selection. Preserve manual URL/auth fallback. |
| Watch tracking: Trakt | OAuth, scrobble/sync code and Settings modal exist. | Third-party account grants access to selected tracking/list data. Revoke and sync direction must be visible. | Optional; never required. Reconfirm scopes and live API behavior before a final integration state. [Trakt API](https://trakt.docs.apiary.io/reference/sync) |
| Film/TV metadata: TMDb | Provider exists; app key/token configuration and vault path exist. | Application credential, not a personal media catalog. Queries/artwork requests leave the device. Attribution/license requirements apply. | Optional metadata, off until user opts in. [TMDb API FAQ and attribution](https://developer.themoviedb.org/docs/faq) |
| TV metadata: TVmaze, TVDB | Provider code/config exists; TVmaze supports no-key access; TVDB credentials/config exist. | Search/enrichment requests transmit query identifiers. Key and pin requirements differ. | Optional, with per-provider disclosure. Treat errors and data provenance distinctly. |
| Subtitles: OpenSubtitles | Provider settings/credential fields exist in metadata config. Exact current end-to-end support is not verified in this pass. | Account/API key and title search may disclose media identifiers. | Keep “existing, needs verification”; do not promise subtitles in setup until playback UI and service behavior are validated. |
| Podcasts: RSS/Atom and OPML | Feed fetch, parse, subscribe, episode cache, progress, import/export exist. | Feed URL access; no account by default. Browser-local storage keys currently not profile-scoped. | Available; state ownership and profile isolation need decision before household setup claims. |
| Books: OPDS | Client, parser, and catalogue settings exist. | Catalogue URL and optional catalogue auth; acquisition and reader formats vary. | Available as catalogue browsing. Do not imply book-cloud identity. Calibre can be investigated via its OPDS/content server. [OPDS specifications](https://specs.opds.io/), [Calibre content server](https://manual.calibre-ebook.com/server.html) |
| Audiobooks: Audiobookshelf | No Kinora connector found. Official API reference says it is outdated. | Self-hosted server with bearer token; needs scoped auth storage, format negotiation and sync semantics. | Proposed. Do not present as working; validate current server API before engineering. [Audiobookshelf API](https://api.audiobookshelf.org/) |
| Music service: Spotify | No Kinora account connector or playback SDK path found. | OAuth scopes do not equal stream/playback entitlement. Development access is currently constrained; the app owner needs Premium and development-mode users are allowlisted. | Proposed metadata/list connection only after legal/product review. Do not promise Spotify streaming or broad public access. [Spotify authorization](https://developer.spotify.com/documentation/web-api/concepts/authorization), [2026 quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes), [2026 migration notes](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide) |
| Listening history: Last.fm | No Kinora connector found. | User-scoped authentication for scrobbling/history, separate from media playback. | Proposed. A small, explicit scrobble scope could be evaluated after profile, consent and revocation design. [Last.fm authentication](https://www.last.fm/api/authentication) |
| Music metadata: MusicBrainz | MusicBrainz appears as Music discovery/metadata reference; a personal-library matcher or authenticated account integration was not verified. | Read queries need a meaningful app User-Agent and must remain at or below one request per second; writes require authenticated submissions. | Proposed enrichment source after local audio indexing exists. Do not build a mass background scan. [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API), [rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) |
| External service: cloud drives | No Google Drive, Dropbox, OneDrive or similar source connector found. | OAuth token lifecycle, folder scope, cache/offline strategy, API quota and remote delete semantics required. | Future capability only. |
| Connected devices: Cast, DLNA, Kinora Remote | Existing code paths; Android Remote builds/launches, but real pairing remains unverified. | Device discovery, pairing identity, fingerprint/token handling, scoped command access and revocation. | Optional and user-triggered. Never equate discovery or QR scan with approval. [Kinora Android plan](../../ANDROID-APPS-PLAN.md) |

### Account connection states

The reusable account subflow is: service purpose and data disclosure → optional browser/device authorization → consent/scopes → success identity and granted access → user-selected sync behavior → safe return to the calling setup step. Also design: cancel, denied access, expired token, network loss, provider outage, partial scope, disconnect/revoke, and retry. Keep token material out of UI text, logs, address fields, exported plain JSON, and screenshots.

## Hardware setup: onboarding handoff

Stage 06B should enter the shared Package 05 studios and pass only the chosen intent, not own duplicate hardware controls. The current Player Control Hub has a Web Audio DSP path. It is not a speaker router, HDMI/AVR controller, bitstream switch, microphone calibration engine, or proof of the actual output format.

| Candidate choice | Current evidence | Required before it can be an active setup control |
|---|---|---|
| Automatic audio configuration | No native speaker topology detection was found. | A native capability report, selected output identity, current effective format, and safe fallback. |
| Mono, stereo, 2.1, 5.1, 7.1, immersive layouts | No verified output-route selection or per-channel hardware test. | Supported operating-system APIs, actual device route, channel test path, and physical device coverage. |
| PCM or passthrough and codec list | No verified setting/current output telemetry. Stream/source format metadata is distinct from output. | Requested, advertised, detected, and actual output format must have separate fields and observable results. |
| Speaker placement and test tones | No calibration service/path confirmed. | Explicitly activated test, known channel playback, user stop, safe level, accessibility and recovery behavior. |
| Audio delay, EQ, dialogue, night mode | Player Web Audio DSP exists; detailed controls live in player surfaces rather than Settings' current Audio group. | Show only for a real active stream and supported AudioContext. State that this is software processing. |
| Display/resolution/refresh/HDR/aspect/decode | No complete native display studio or actual output telemetry established. | OS display inventory plus playback decoder/output telemetry, test pattern with clear exit, and device-level verification. |
| Subtitle appearance | Existing subtitle preferences and player controls exist. | Preview sample and effective playback state; do not claim a track exists before source inspection. |

Onboarding hardware states: **Detected** means an API observed a capability; **Selected** means the user chose a preference; **Requested** means the app asked the platform to apply it; **Effective** means the platform confirms it; **Output observed** means telemetry/readback confirms the current stream/output. If a stage cannot be read back, state “not verified.”

## Complete screen and interaction inventory

This inventory is the intended design surface for the next visual pass. “Shared” means one reusable pattern with content adapted by branch, not identical screens everywhere. Future or unsupported entries are informational/unavailable states, not active controls.

| Screen or surface | Shared/conditional/platform-specific | Purpose and core interactions | Key states |
|---|---|---|---|
| Welcome and entry choices | Shared | Introduce Kinora, no Kinora account requirement, and Easy, Advanced, Restore, Samples, Later. | Default, focus, sample disclosure, skip/later. |
| Setup mode selection | Shared | Select guided path vs task hub. Can be a welcome choice, not a redundant extra page. | Mode selected, continue, preserve draft when switching. |
| Accessibility shortcut | Shared, first-run global access | Expose effective text, contrast, motion, captions/focus controls. | Default, enabled, unsupported, preview, reset. |
| Viewing experience | Conditional | Identify desktop/touch/remote intent only when it changes real layout/input behavior. | Automatic default, manual choice, unsupported platform. |
| Appearance selection | Shared | Preview current established appearance options; preserve current custom preferences. | Selected, preview, reset, high contrast/reduced transparency. |
| Interest selection | Shared | Choose supported content families. | Empty, multi-select, planned/unsupported explanation. |
| Profile creation | Optional branch | Create/choose household profile; never require account. | New, edit, cancel, duplicate name, Kids Mode, PIN. |
| Add Media choice | Shared conditional entry | Choose location and media purpose. | Supported, unavailable, help, return. |
| Native file/folder picker | Platform-specific native dialog | Select one or more user-approved roots. | Permission granted/denied, cancel, disconnected, empty folder. |
| Library classification | Local media conditional | Classify Movies or TV, name library, set supported scan behavior. | Suggested classification, manual override, unsupported types. |
| Multiple folder locations | Local media conditional; UI addition needed | Add/reorder/remove roots before scan while honoring backend folders list. | Add, remove confirmation, path duplicates, inaccessible root. |
| Storage discovery | Platform-specific | Show actual volumes and availability, without implying NAS discovery. | Loading, available, disconnected, unavailable measurement. |
| Network discovery | Optional and explicit only | Discover supported Cast/DLNA/Kinora endpoints only after user action. | Permission, scan progress, no devices, identity mismatch, cancel. |
| Media-server selection | Server branch | Select Plex/Jellyfin/Emby or manual endpoint. | Available type, proposed type, offline. |
| Provider authentication | Account/server child flow | Reuse provider flow and credential store. | Auth pending, granted scopes, cancel, deny, expired. |
| Playlist import | TV branch | Add M3U or supported portal details, validate through native path. | Read, preview, parse error, success, duplicate, retry. |
| Source validation | Source child state | Distinguish accepted format, connection reachability, guide match, and actual playback. | Each validation result independent; never fake success. |
| Integration catalogue | Shared destination; filtered by chosen interests | Browse integrations by purpose and maturity label. | Available, needs verification, partial, proposed, unsupported. |
| Account connection and permissions | Optional child flow | Explain read/write/sync scope and authorize/revoke. | Consent, success, partial access, denial, reconnect, revoke. |
| List synchronization | Trakt/other list branch | Choose direction, list mapping, conflict policy, last sync. | Not connected, choose lists, conflict preview, sync result. |
| Metadata preferences | Optional | Choose local/source-only vs named enrichment providers. | No credentials, enabled, provider error, attribution. |
| Guide configuration | TV conditional | Add guide, match channels, hand-correct if needed. | No guide, import, unmatched channels, manual match, retry. |
| Audio output | Future Package 05 dependent | View detected output and supported software controls. | Unsupported, detected, selected, effective, unverified. |
| Speaker selection and calibration | Future Package 05 dependent | Choose only real outputs, then calibrate only with verified native path. | No output, connection lost, test active, cancel, completion. |
| Display selection and picture calibration | Future Package 05 dependent | Show actual display capabilities and safe preview if implemented. | Detected, selected, applied, unknown, restore. |
| Controller/input setup | Shared, input-specific | Test keyboard, touch, remote, or gamepad navigation with accessible focus. | Input found, no input, button test, map saved, reset. |
| Backup selection and restore preview | Restore entry | Inspect before any write. | File chooser, wrong password, compatible/incompatible, item counts, cancel. |
| Migration and conflict preview | Proposed per importer | Map source data and collisions before apply. | Unsupported importer, preview, conflict, cancel, partial import. |
| Review | Shared | Summarize chosen activities, saved settings, connections, skipped work and attention. | Edit branch, unresolved attention, ready, empty setup. |
| Background preparation | Shared when operations selected | Scan/import/metadata tasks with truthful task center updates. | Queued, running, progress only if real, pause/cancel/fail/retry. |
| Completion and destination | Shared | Explicitly finish or leave; open relevant route. | Complete with results, deferred tasks, no source, sample route. |
| Setup continuation | Global overlay/Settings entry | Reopen checklist without replaying completed operations. | Resume, review, change mode, finish, dismiss. |

## Reusable component inventory

Reuse current components and services first. New names below describe design roles, not approved implementation modules.

| Component role | Reuse or owner | Responsibility |
|---|---|---|
| Setup shell and progress | New Stage 06B presentation around router state | Sticky, non-clipping progress; back/continue; safe-area and input-mode layout. |
| Choice row/tile | Existing Button, Radio, Checkbox, Card design-system patterns | One decision with label, consequence, status, focus and keyboard/remote behavior. |
| Capability status | Existing Badge/StateBlock/HubStreamStatus patterns | Show implemented/partial/unverified/unavailable without implying success. |
| Integration tile and detail | Reuse provider/settings components; no second connector UI | Provider purpose, maturity, scopes, platform and connection state. |
| Import preview | Reuse playlist, guide, OPML, OPDS reports | Safe counts, detected format, errors, provenance and explicit apply. |
| Root picker summary | `LocalMediaTab` / native picker; evolve shared surface | Accessible root list, availability, content type and scan controls. |
| Review summary | New composition fed from existing stores | Show user-chosen outcome, work, connection state and revisit links. |
| Background task row | Existing BackgroundTaskCenter | Real queued/running/progress/cancel/retry state. |
| Permission disclosure | Shared new copy/layout, existing platform/native operations | What access is needed, why, destination, scope, and later/reject behavior. |
| Inline help/learn more | Existing tooltips/dialog patterns | Explain source terms only where the user encounters them. |

## State, persistence and navigation

Keep setup state separate from the data being configured. Proposed onboarding record: schema and campaign version; entry route; active setup mode; selected interests; active branch and checkpoint; per-section status; real operation IDs/statuses; explicit `completed` or `dismissed`; and timestamps. Do not copy source addresses, credentials, media paths, or library payloads into this record.

The existing global setup marker is `kinora.setup.v1` with a `done` flag and active step. `setupDone` is also inferred from source or server presence. Replace this inference only after deciding whether the welcome is installation-scoped and preferences are profile-scoped. Current setup progress is global, while multiple data stores have different scoping. Do not key progress to an account that does not exist.

| Action | Required behavior |
|---|---|
| Back | Return to prior step with choices intact. Never repeat a completed import. |
| Continue | Validate only the active step and only its real requirements. Expose field-level errors and focus the first issue. |
| Skip | Skip this optional branch, mark it optional/deferred, and continue. Do not imply complete configuration. |
| Save and leave | Persist safe setup state, cancel or retain work according to the owning service, then return to Home. |
| Resume | Rehydrate progress and query actual operation state before showing a result. |
| Change mode | Preserve compatible choices and completed connections. Do not silently delete or duplicate sources. |
| Edit completed section | Return to the section and update one owning store. Recalculate dependent summary. |
| Nested authentication | Open as child flow; preserve calling step; return with success, denial, or cancellation. |
| Cancel restore/import | Keep prior configuration unchanged. If partial apply exists, expose rollback/repair plan and exact counts. |
| Finish | Explicit user action. A source, profile, guide, or connection never sets this implicitly. |
| Continue background work | Handoff with task center status and destination. The app must not claim completion while selected tasks remain in progress. |

At narrow widths, replace a horizontal full-step list with a visible current step, total/phase context, and overflow-free navigation. On TV, show current step and clear directional focus. On mobile, keep primary action reachable above the safe area. A virtual keyboard must not cover URL entry, feedback, or primary action. Apply keyboard, screen reader, switch/remote, touch, reduced motion, high contrast, and large text to every state.

## Visual direction review

Three distinct welcome compositions are stored in the [direction gallery](ONBOARDING-DIRECTION-GALLERY.md). Their visual comparisons do not establish implementation approval.

| Evaluation | Cinematic Experience | Spatial Configuration Studio | Adaptive Hybrid |
|---|---|---|---|
| Composition | Immersive image field with controls integrated over the scene. | Stable setup workspace with persistent navigation, main choices and preview rail. | Cinematic introduction above a separate, practical choice area. |
| Brand and emotional entry | Strongest immediate entertainment signal. | Strongest signal of precision and control. | Keeps the emotional welcome while shifting to task UI. |
| Information hierarchy | Simple if the image stays subordinate to the action. Current concept gives five entry paths strong hierarchy. | Most explicit preview and process explanation, but its first screen already approaches a configuration dashboard. | Clear separation of promise, interest, and setup path. |
| Accessibility and responsive behavior | Image brightness can undermine contrast; mobile requires reflow and possibly a separate crop. | Stable structure is easier to navigate, but density and persistent rails consume small screens and viewing distance. | More flexible; image area can reduce on mobile/TV while keeping choices in a stable region. |
| Material quality | Shows translucency in context but can turn controls into overlays. | Shows floating surfaces and solid data regions, but current concept is card-heavy and too dense. | Can use the approved surface roles in both contexts without making every step cinematic. |
| Functional complexity | Requires strong fallback image, text scrim, loading and contrast rules. | Requires route/progress model and meaningful preview data; larger first-screen content load. | Requires two compositions and transition behavior, but both can share the same setup state and controls. |
| Scale across nine screens | Risk of overusing large imagery where it does not aid a task. | Easy to extend, with risk of feeling like admin software. | Task-specific balance: cinematic only for orientation, studio only for configuration. |
| Main trade-off | Emotion and distinction vs legibility and asset dependence. | Control and confidence vs cognitive load and generic settings feel. | Balanced and adaptable vs less singular visual signature. |

**Recommendation:** use Adaptive Hybrid as the working direction for the next design pass. It most directly meets the dual requirement of a memorable welcome and genuinely usable setup tasks. Borrow the Cinematic direction's restrained art scale and the Studio direction's clear task/status patterns only where those patterns help. Do not adopt the current Studio mockup's density. This is a recommendation, not owner approval.

The concept images are generated explorations. They contain synthetic sample imagery and some placeholder copy. In particular, the first visible Cinematic iteration's “works fully on your device” sentence is too broad because selected services and metadata can contact third parties. Do not reuse that line. None of the concept images prove a connector, hardware capability, or application behavior.

### Nine-surface composition map

This maps the three directions across the requested high-value screens. It is a layout and hierarchy specification for the next visual pass; only Welcome has generated screen comps in this review package. The screen-level states and behavior are defined in the inventory above.

| Surface | Cinematic Experience | Spatial Configuration Studio | Adaptive Hybrid |
|---|---|---|---|
| Welcome | Full-bleed environment, concise product promise, overlaid path choices in a stable dark zone. | Stable workspace, setup nav, five entry paths and a path preview. Reduce the current density before use. | Image-led promise above a separate, lighter row of setup paths. |
| Easy vs Advanced | Two prominent choices integrated into scene; Restore/Samples/Later stay secondary but visible. | Two-column comparison of commitment and included tasks. | Easy is primary; Advanced is a concise alternative with a clear consequence. Restore and samples remain independent paths. |
| Media interests | Group a few selectable interests over a quiet art field; image never carries essential text. | A list grouped by actual capability, with maturity labels and an explanation of selected branches. | A short, scannable interest selection below a small visual introduction. |
| Add Media | Large source-location imagery supports local folder/server/TV choice; source kind follows location. | Searchable, categorized source list with supported/partial/unavailable state and relevant details on selection. | Select location first, then show only relevant source types and a compact preview of what Kinora will read. |
| Library classification | Split preview of the selected folder and content classification; cinematic art is secondary to source truth. | Structured roots, type, library name, scan policy and detected-file summary. | A brief classification step with suggested Movies/TV choice, editable roots and an honest scan summary. |
| Integrations | Provider marks and purpose in editorial groups; available and proposed services clearly separated. | Filterable purpose catalog with status, permissions and platform columns in a dense but readable list. | Curated services for selected interests, with one “browse all integrations” route and visible maturity states. |
| Advanced Setup overview | Visual overview of configured experiences; image only decorates section entry, never status. | Task hub with categories, dependency states, and next actions. This direction best fits this screen. | Stable task workspace with a restrained ambient header and editable branch groups. |
| Audio and speaker configuration | Use a real output identity/visual only if the device reports it; keep the active test unmistakable. | Show detected route, supported controls, selected preference and effective output as separate facts. | Short explanation followed by the shared Package 05 studio; no second onboarding-specific control set. |
| Review and completion | Return to the chosen media outcome with a scene and truthful completion summary. | Operational summary of completed, deferred and attention items with edit links. | A clear “ready for your chosen experience” headline, compact configuration summary, and optional tasks below. |

### Responsive composition targets

| Surface | Desktop | Mobile | Television and remote |
|---|---|---|---|
| Welcome | 1440 x 1024 concept viewport; keep actions visible without scrolling. | 390 x 844; collapse image area, keep entry choices and focus visible, no app/device bezel in design art. | 1920 x 1080 and 3840 x 2160 concepts; larger viewing-distance type, full-width focus targets, one action group at a time. |
| Configuration | Persistent step context and sticky primary action, use the route's space rather than a narrow central form. | Single column, sticky bottom action above safe area, no clipped progress or keyboard-covered fields. | Left/right directional order, visible focus, long labels that remain readable, no pointer-only hover. |
| Advanced hub | Multi-column task group only when it improves scanning; no nested card stacks. | Single-column categories with state and next action adjacent. | Large section rows, consistent Back behavior, no dense status table at viewing distance. |

These are design targets, not verified support claims. Physical TV/remote and mobile device evidence remains assigned to Package 07 and Package 08.

## Workstream and package coordination

| Contract | Current owner | Stage 06B dependency and boundary |
|---|---|---|
| Colors, materials, geometry, type, motion, shared controls, shell | Chat 1, Spatial Glass Stages 01-06 / Package 01 | Reuse semantic tokens/components. Do not change global palette, add parallel material tokens, or change shell navigation independently. |
| Home, source-aware sample actions, playback, TV and cinema | Chat 1, Package 01/02 and owning media stages | Onboarding links into existing routes. Keep sample/provenance defects with their assigned stages; onboarding cannot close them. |
| Providers, media identity, metadata, artwork, caches, library and sources | Package 04 | Reuse connectors and contracts; send required missing capability list to Package 04 rather than duplicate service logic. |
| Audio, speakers, display, video and microphone studios | Package 05 | Onboarding only enters a verified shared studio; calibration/control implementation belongs there. |
| Devices, voice, external agents, connected services | Package 06 | Require identity, explicit scopes, consent and revocation from the owning APIs. |
| Android, Kinora Remote, TV Box, Fire TV and input | Package 07 | Platform-specific support and physical-device acceptance stay with Package 07. |
| Accessibility, localization, performance, security and acceptance | Package 08, applied throughout | Every setup component carries keyboard, remote, touch, screen reader, large text and reduced-motion requirements. |

Before implementation, exchange a compact contract with Chat 1 and owning packages: route and surface ownership, shared component APIs, preference keys, provider capability states, command/security boundaries, profile scope, and test fixtures. The present environment shows unstaged changes in Chat 1-owned UI files and a pre-push typecheck failure in those files. This proposal does not edit, stage, commit, revert, or claim those changes.

## Additional opportunities and proposed order

| Opportunity | Value | Dependency and risk | Suggested sequence |
|---|---|---|---|
| Device-to-device setup transfer | Enter Wi-Fi, URLs and credentials more easily on TV/remote contexts. | Secure pairing, data minimization, revocation and Android QR verification. | Later, after Kinora Remote real-device acceptance. |
| QR-assisted server authentication | Reduce typing for Jellyfin/Plex-like server flows on TV. | Provider-supported pairing and trusted return path; discovery alone is not approval. | Validate per provider, then offer selectively. |
| Offline-first setup | Let appearance, accessibility, sample exploration, local file choice and setup review work without network. | Current native local file path and browser localStorage behaviors need audit. | Design now; implement only on supported platforms. |
| Configuration presets | Give families, film collections, or home cinemas a starting point. | Presets must change real named settings and expose all changes; no decorative presets. | After profile/data scope and Studio contracts. |
| Portable library configurations | Move library definitions without media files or credentials. | Paths are device-specific; schema needs portability markers and remapping. | After encrypted backup behavior is audited. |
| Network interruption recovery | Resume imports and scans without losing the user's choices. | Owning operations need durable task identity and cancel/resume semantics. | Coordinate with Packages 04/05/06. |
| First-play verification | Confirm a real source can open before telling the user the experience is ready. | User consent to play; no background stream probing; source and DRM constraints. | Optional user-initiated check after source setup. |
| Capability-based recommendations | Suggest settings from actual detected platform/device output. | Detection contract, stale report invalidation, observable effective result. | After Package 05 capability APIs. |
| Setup continuation checklist | Keep incomplete jobs discoverable after onboarding. | Shared task status and actual operation IDs. | Reuse BackgroundTaskCenter where behavior is real. |

## Owner decisions and review gate

1. Choose a visual direction or request a focused revision. Adaptive Hybrid is the recommendation; it is not accepted by this document.
2. Confirm whether onboarding progress is installation-scoped while selected preferences remain profile-scoped, or whether both use explicit profile scope.
3. Confirm restore behavior: inspect first, then replace, merge, or import selected categories. Current restore semantics must be verified before presenting these choices.
4. Confirm which current connectors may appear in Easy Setup after real service/platform verification: media servers, Trakt, metadata, OPDS, podcasts, and Radio.
5. Confirm whether sample exploration is a temporary separate environment or a persistent demo mode that may coexist with personal sources. Preserve provenance either way.
6. Confirm the v0.6.2 design evidence targets. Android phone, Android TV/Fire TV, and physical controllers must not inherit desktop support claims.
7. Confirm that the next visual pass should produce the nine high-fidelity surfaces in the selected direction, followed by mobile and TV compositions and a static/interactive concept review.

The owner's earlier instruction remains **Skip `/impeccable init` for now**. The Phase 2 flow uses the current Kinora design system and does not create a parallel design system. The next design action is owner review of these three directions and the architecture.

## Verification requirements for later implementation

| Area | Minimum evidence |
|---|---|
| Setup navigation/state | Fresh install, complete, later, skip branch, mode switch, restart, resume, profile switch, reopen from Settings. |
| Sources | Each supported source kind, invalid/duplicate input, actual connection, import cancel, credential privacy, retry and removal. No tests reach public sources or streams. |
| Local media | One/multiple roots, empty/missing/disconnected folder, unsupported files, duplicates, permission rejection, cancellation, large library, scan restart. |
| Restore/migration | Wrong password, damaged/newer backup, data counts, replace/merge mapping, credential/path handling, cancellation, recoverability. |
| Optional accounts | Scopes, denial, expiry, refresh, revocation, rate/maintenance errors, reconnect, offline. Use provider fixtures. |
| Profiles | Data ownership for every store, Kids Mode, PIN set/verify/lockout/reset, delete cascade. |
| Hardware | Capability unavailable vs not tested, selection vs effective setting vs actual output, physical device tests for claimed controls. |
| Access and input | Keyboard, screen reader, directional remote/gamepad, touch, virtual keyboard, focus, safe areas, large text, high contrast, reduced motion. |
| Responsive visual evidence | Exact commit, route, step, viewport, input mode, appearance, preferences, fixture provenance, screenshots and side-by-side inspection. Include 320/375 widths and TV viewing-distance captures. |
| Background work | Real progress only, retry, cancellation, app restart, source disconnect, partial failure and destination handoff. |

## Sources checked

### Repository sources

- [Current Setup](../../../src/screens/Setup.tsx), [Setup styles](../../../src/screens/Setup.css), [state](../../../src/state/store.tsx), and [routing](../../../src/App.tsx)
- [Local media UI/state/native indexer](../../../src/screens/LocalMediaTab.tsx), [local media provider](../../../src/state/localMedia.tsx), and [Rust implementation](../../../src-tauri/src/local_media.rs)
- [Settings](../../../src/screens/Settings.tsx), [media-server manager](../../../src/lib/mediaServer/manager.ts), [Trakt](../../../src/lib/trakt.ts), [podcasts](../../../src/screens/PodcastsScreen.tsx), [books](../../../src/screens/BooksScreen.tsx), and [reader](../../../src/components/BookReaderModal.tsx)
- [Android plan](../../ANDROID-APPS-PLAN.md), [design standard](DESIGN-STANDARD.md), [Package 01 report](PACKAGE-01-REPORT.md), [Package 02 report](PACKAGE-02-REPORT.md), and [current visual audit](SCREEN-BY-SCREEN-VISUAL-AUDIT.md)

### Primary provider references

- [Spotify authorization](https://developer.spotify.com/documentation/web-api/concepts/authorization), [quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes), and [February 2026 changes](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
- [Trakt sync API](https://trakt.docs.apiary.io/reference/sync), [TMDb FAQ](https://developer.themoviedb.org/docs/faq), [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API) and [rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)
- [Plex API](https://developer.plex.tv/pms/), [Jellyfin Quick Connect](https://jellyfin.org/docs/general/server/quick-connect/), and [Emby API key authentication](https://dev.emby.media/doc/restapi/API-Key-Authentication.html)
- [OPDS specifications](https://specs.opds.io/), [Calibre server manual](https://manual.calibre-ebook.com/server.html), [Audiobookshelf API reference](https://api.audiobookshelf.org/), and [Last.fm authentication](https://www.last.fm/api/authentication)
