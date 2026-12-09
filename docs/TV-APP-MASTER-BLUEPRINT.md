# Kinora TV App Master Blueprint

**Current source baseline:** `c878176bae44658aceedd9fa7ed133f1e91264a2` (built on `origin/v0.6.2` base `eeff957d8de54267409ddbdc0c44daeef49cf10a`)  
**Current checkout reviewed:** `51d4bfc2d7267979f205688ad013f0854648f3f6` (2026-12-09)  
**Source delta after the baseline:** 8 commits, 25 files, +797/-66. Source changes: live seek honesty in `src/state/playbackContext.tsx`, `src/state/playbackContext.test.tsx` and `src/screens/Player.tsx`; the visible Settings group label in `src/screens/Settings.tsx` and `Settings.css`; new Settings and sidebar regressions; sources streaming and native smoke changes in `src-tauri/src/sources.rs`, `guides.rs`, `lib.rs` and `scripts/native-smoke/`.  
**Application version:** `0.6.2`  
**Prepared:** 2026-12-09  
**Evidence type:** source reconstruction and local artifact inspection. This document does not claim owner approval, independent acceptance, live-provider availability, native runtime acceptance, or physical-device support.

## Purpose and authority

This is the current codebase and system architecture index for Kinora. It replaces stale technical facts from the historical v0.6.0 blueprint while preserving that file as a dated historical source. It is an index and explanation, not a second product roadmap or an acceptance record.

The source requirements register, [programme roadmap](design/spatial-glass-programme/PROGRAMME-ROADMAP.md), release readiness record, and domain-specific ledgers keep authority in their existing scopes. The local Fedora work queue is `.local/reports/kinora-fedora-task-queue-2026-12-07.json` and is intentionally ignored by Git.

The historical `TV_APP_MASTER_BLUEPRINT.md` exists at Git commit `61149967e8d7bdffdb1f8678fb2426a49759cbab` (2026-11-26), reports application version 0.6.0, and is 17,841 words. It is not current implementation evidence. This reconstruction does not restore or edit that file.

### Evidence labels

- **Source confirmed:** present in the current source or configuration at the baseline above.
- **Locally exercised:** a repository test or local fixture exercises the named behavior. The scope is the named test only.
- **Recorded, not current acceptance:** an existing report or test record predates this source baseline or covers a different build.
- **Not verified:** live service, account, signing key, remote policy, native runtime, accessibility technology, or physical device evidence is absent.

## System summary

Kinora is a React and TypeScript application in a Rust and Tauri 2 desktop shell. The React layer owns presentation, routes, profiles, preferences, catalogue state and browser-mode fallbacks. Rust owns guarded network access, source parsing and persistence, playback proxy sessions, native media/file access, credentials, device bridges, updater verification and the optional headless server. `src/lib/native.ts` is the typed, validated frontend-to-Rust boundary. Browser development and Vitest remain usable without Tauri.

The product has three different content states: built-in demonstration data, user-configured sources and locally acquired media. A catalogue entry, source listing, metadata record or advertised stream is not evidence that media was fetched or played. UI copy and capabilities must preserve that distinction.

```mermaid
flowchart LR
  UI[React routes and components] --> State[Profile and feature state]
  State --> Bridge[src/lib/native.ts]
  Bridge --> IPC[Tauri commands and explicit capabilities]
  IPC --> Rust[Rust native services]
  Rust --> Store[Private files and scoped caches]
  Rust --> Guard[Guarded fetch and parser boundary]
  Guard --> Sources[User-authorized sources]
  Rust --> Stream[Opaque kstream session handles]
  Stream --> Video[WebView media pipeline]
```

The diagram describes source ownership, not proof that a particular provider or device is available.

## Repository map

| Area | Ownership and principal files |
|---|---|
| Application shell | `src/main.tsx`, `src/App.tsx`, `src/styles/`; startup, routing, shared chrome, global overlays and providers |
| Screens | `src/screens/`; one route family per screen and its local styles |
| Shared UI | `src/components/`, `src/components/design-system/`; reusable controls, cards, overlays, player surfaces and feedback |
| Client state | `src/state/`; profiles, store, playlists, guide matching, playback, local media and user preferences |
| Client libraries | `src/lib/`; typed native bridge, guarded command wrappers, playback, navigation, capability registry, input, sync and parsers |
| Data and provenance | `src/data/`; demo catalogue, source metadata, classification, provider adapters, artwork matching and provenance |
| Native desktop/server | `src-tauri/src/`; Rust commands and services. `src-tauri/src/main.rs` starts the desktop shell; `src-tauri/src/bin/kinora_server.rs` is the server binary |
| Native policy | `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json`; command declaration, explicit grants, window and CSP |
| Test and development tools | `scripts/`, `.github/workflows/`, `src-tauri/Cargo.toml`, `package.json` |
| Product and stage evidence | `docs/`, especially `docs/design/spatial-glass-programme/`; records have their own dates, scope and acceptance state |

The full tracked current-code file ledger is appended below. It is a file index, not proof that every file or state has been behaviorally reviewed.

## Startup, providers and routing

`src/main.tsx` imports fonts and global styles, waits for podcast-profile storage initialization, then renders `App` under React Strict Mode. The provider stack in `src/App.tsx` is `ProfileProvider`, `StoreProvider`, `LocalMediaProvider`, and `UpdaterProvider`, with router/shell behavior inside the application. The shared shell owns sidebar, page region, notifications, guide/remote hints, persistent audio transport, guided tour, updater and global overlays. Setup and video-player routes have shell exceptions. Route contents use Suspense and an error boundary.

The current route table is parsed from `src/App.tsx` in the appended source index. `/guide` redirects to `/live`; `/dev/material-lab` is registered only in development; `*` is the fallback. Routes are not equivalent to screens because aliases can share components and conditional surfaces can mount inside a route.

## Frontend ownership

- `src/state/store.tsx` is the central application state provider. It joins demonstration and saved sources, programme/guide data, preference and profile context, and specialized state hooks. It restores saved native sources before refreshing configured addresses; stream addresses remain in native-controlled paths.
- `src/state/profiles.tsx` owns profile identity and profile lifecycle. Personal media, playback progress, podcast subscriptions and other scoped state must keep the profile boundary stated by their storage key or native vault.
- `src/state/playlists.ts` and `src/state/guides.ts` own client transitions and generation tokens. Stale imports or refreshes must not overwrite newer user choices.
- `src/state/playbackContext.tsx` owns cross-screen playback state and session intent. `src/lib/playback.ts` and `src/lib/native.ts` preserve the UI/native boundary.
- `src/data/provenance.ts` distinguishes source provenance from operational capability. Resource presence or metadata alone does not mean directly playable.
- Theme, colour, geometry, typography, motion and material resolvers live in `src/lib/` and their semantic tokens in `src/styles/`. `DESIGN.md` and the Spatial Glass programme ledgers specify the design source and stage gates.

This ownership map is descriptive. A specialized store or provider remains authoritative for its own domain; no generic state rewrite is implied.

## Native boundary, network and playback

`src/lib/native.ts` is the only supported React-to-Rust bridge. It validates command responses and returns browser-safe fallbacks when Tauri is absent. Rust command declarations are maintained in `src-tauri/build.rs`; permission grants are explicit in `src-tauri/capabilities/default.json`. Current read-only comparison finds 133 declared commands, 133 invoke handlers and 133 explicit allow permissions with no name differences across those lists.

All outbound provider/source requests go through `src-tauri/src/fetch.rs`. It disables proxies, checks destinations and redirects, applies per-policy bounds, and avoids surfacing full URLs in errors. Parsers own format-specific validation: `m3u.rs`, `xmltv.rs`, `source_index.rs`, `xtream.rs`, `stalker.rs`, `opds` and podcast parser code. Source addresses and credentials are sensitive and must not move into generic exports, logs or webview-readable state.

The webview does not receive upstream video stream addresses. Rust opens a bounded playback session and returns an opaque `kstream://localhost/<handle>` URI. `stream.rs` and `hls.rs` mediate and rewrite supported resources; DASH has a separate guarded rewrite path. DRM and unknown URI-bearing HLS tags fail closed. CSP in `tauri.conf.json` keeps the app origin and local stream protocol constrained.

`sources.rs` owns saved playlist/guide addresses and encrypted-at-rest records with validated migrations. `guides.rs` owns parsed guide state, cache and generations. Metadata, podcast and media-server secrets use native vault paths where available. Browser-only behavior must not be described as native filesystem or credential-vault support.

## Native service index

| Service area | Current Rust modules |
|---|---|
| Parsing and guarded fetch | `fetch.rs`, `ingest.rs`, `m3u.rs`, `xmltv.rs`, `source_index.rs`, `source_index_store.rs`, `setup_fetch.rs`, `xtream.rs`, `stalker.rs`, `opds` client in TypeScript |
| Persistence and credentials | `sources.rs`, `guides.rs`, `metadata_vault.rs`, `pin.rs`, `updater.rs` |
| Playback, recording and downloads | `stream.rs`, `hls.rs`, `dash.rs`, `dvr.rs`, `downloader.rs`, `local_media.rs` |
| Server, client sync and device bridges | `headless.rs`, `remote_server.rs`, `lan_proxy.rs`, `receiver_relay.rs`, `google_cast.rs`, `dlna.rs`, `parking.rs` |
| Optional platform speech | `linux_speech.rs` |
| Desktop registration | `lib.rs`, `main.rs`, `build.rs` |

The 133-command index and exact explicit grant names are generated from the current command list and appended below. The three source declarations agree at this SHA; this is a read-only inventory, not a substitute for `npm run guard` or hosted CI.

## Persistent data and privacy boundaries

There is no single database. The application combines profile-scoped browser state, Rust-owned files, bounded caches and session-only native state. Current data owners include:

| Data | Owner and boundary |
|---|---|
| Preferences, library and feature state | `src/state/store.tsx` and specialized state modules; local browser persistence with migrations and validation |
| Personal media, queues and history | `src/state/mediaLibrary.ts`; keys are scoped by active profile where specified |
| Imported playlist and guide source records | `src-tauri/src/sources.rs`; private app-data storage, source addresses encrypted at rest and checked before use |
| Parsed guide caches and matches | `src-tauri/src/guides.rs`; guide IDs constrained for cache paths, per-operation generation drops stale results |
| Podcast feed and progress | `src/state/podcastSubscriptions.ts`, Rust feed bridge, profile-scoped storage and parser fixtures |
| Provider credentials | Native metadata/media-server/Trakt vault commands; never infer persistence when using browser mode |
| Playback sessions | Rust in-memory opaque handles; not stored in saved-source records or localStorage |
| Demonstration catalogues | `src/data/`; fictional/sample records remain labelled as demonstrations |

Profile deletion, migration, damaged-state recovery and backups have separate rules in their owning modules. A report or UI mock does not prove actual account isolation or installed-package behavior.

## Media and integration boundaries

The current local integration assessment is `docs/INTEGRATION-CAPABILITY-MATRIX.md`, checked against source on 2026-12-05. Its scope is local code/tests and it explicitly distinguishes implementations from verified providers. Recent commits after that date require a current-source reconciliation before using the table as a complete current verdict. Existing code includes user-supplied M3U/XMLTV, Xtream and Stalker sources, user-submitted source indexes, metadata adapters, media-server adapters, RSS/Atom, OPDS, Trakt, subtitles, local media and partial Cast/DLNA/client-server flows. The matrix identifies unsupported or unverified capabilities separately.

No provider credential, third-party URL, real stream, TV receiver, microphone, store, or account was used to prepare this blueprint. These are not service-availability claims. Regional official rating/icon work deferred to v0.7.0 remains outside the v0.6.2 work scope.

## Build, test, CI and release

`package.json` is the frontend version authority; Tauri and Cargo derive their version from it. `npm run doctor` is the read-only toolchain preflight. `npm run typecheck`, `npm test`, `npm run test:rust`, `npm run guard`, and `npm run test:gate` are focused or staged local checks. `scripts/native-smoke/` creates synthetic fixtures and isolated XDG profiles; it is the only permitted native smoke route for this task.

Workflow definitions are in `.github/workflows/`: `ci.yml`, `docker.yml`, `promote.yml`, `release.yml`, `security.yml`, `staging.yml`, and `store-publish.yml`. Their presence does not establish remote branch protection, environment variables, secrets, hosted success, signing, or publication. The local release workflow stages artifacts, verifies checksums/signatures, tests asset URL reachability before `latest.json`, then uploads the updater manifest last. No promotion, release, remote variable, branch, target, or artifact was changed for this task.

The full current command list is available in the generated appendix. The complete registered Rust/native commands are also listed in `src-tauri/build.rs`, handled in `src-tauri/src/lib.rs`, and granted in `src-tauri/capabilities/default.json`.

## Current gates and unresolved evidence

- The 45 requirement records remain in `MASTER-REQUIREMENTS-REGISTER.json`; implementation status and acceptance status are distinct.
- The original 66 visual findings remain unavailable, unreconstructed, blocked and unaccepted. Do not substitute the 30 open local visual findings, 22 source observations or 114 KIN release issues.
- Workgroup 04 remains open pending owner and native acceptance. Release-profile measurements and any separate packaged-RPM profiles must always be tracked against their exact binary hashes without relaxing `scripts/native-smoke/performance-budget.json`. Do not start Workgroup 05 until Workgroup 04 is accepted.
- Native, browser and visual windows remain ordered Guide, QA, Visual, Media. Do not run concurrent heavy work; confirm the prior process is stopped before the next slot.
- The saved issue worksheet is dated 2026-12-02, not a live issue tracker read. The original-chat file notes that oldest pages from three conversations were not verified.
- Current code review, test output, generated screenshots, browser evidence, native evidence, owner approval and independent acceptance are separate evidence classes.

## Source indexes

The appendices below are generated from checked-out source at the baseline SHA. They are snapshots, not generated-at-build APIs. The delta line above lists source changes after the baseline, so the appendices are an index, not a complete current inventory. Re-run the census before treating them as complete. Update this document only after checking current ownership and preserving unrelated edits.

### Route index

| Path | Element | Classification |
|---|---|---|
| `/` | `Home` | Production |
| `/discover` | `DiscoverScreen` | Production |
| `/genres` | `DiscoverScreen` | Production |
| `/genres/:genreId` | `GenreBrowseScreen` | Production |
| `/genres/:genreId/:subgenreId` | `GenreBrowseScreen` | Production |
| `/live` | `LiveTV` | Production |
| `/guide` | `Navigate` | Redirect |
| `/recordings` | `Recordings` | Production |
| `/movies` | `Movies` | Production |
| `/movies/:id` | `MovieDetail` | Production |
| `/series` | `SeriesBrowse` | Production |
| `/series/:id` | `SeriesDetail` | Production |
| `/series/:id/episode/:epId` | `SeriesDetail` | Production |
| `/tv-shows` | `SeriesBrowse` | Production |
| `/tv-shows/:id` | `SeriesDetail` | Production |
| `/tv-shows/:id/episode/:epId` | `SeriesDetail` | Production |
| `/radio` | `RadioScreen` | Production |
| `/music` | `MusicScreen` | Production |
| `/podcasts` | `PodcastsScreen` | Production |
| `/audiobooks` | `AudiobooksScreen` | Production |
| `/documentaries` | `DocumentariesScreen` | Production |
| `/education` | `EducationScreen` | Production |
| `/news` | `NewsScreen` | Production |
| `/sports` | `SportsScreen` | Production |
| `/books` | `BooksScreen` | Production |
| `/culture` | `CultureScreen` | Production |
| `/gaming` | `GamingScreen` | Production |
| `/nature-science` | `NatureScienceScreen` | Production |
| `/language` | `LanguageScreen` | Production |
| `/archives` | `ArchivesScreen` | Production |
| `/search` | `Search` | Production |
| `/library` | `Library` | Production |
| `/artwork` | `ArtworkLibraryScreen` | Production |
| `/manage/artwork` | `ArtworkLibraryScreen` | Production |
| `/sources` | `Sources` | Production |
| `/sources/add` | `AddSource` | Production |
| `/settings` | `Settings` | Production |
| `/settings/:section` | `Settings` | Production |
| `/watch/:ref` | `Player` | Production |
| `/setup` | `Setup` | Production |
| `/help` | `HelpCentre` | Production |
| `/dev/material-lab` | `MaterialLab` | Development only |
| `*` | `NotFound` | Fallback |

Count: 43 route elements, including one redirect, one development-only route and one fallback. There are 41 explicit non-development route paths.

### Rust command and permission index

Registered command count: 133. The command declaration, invoke handler and explicit grant names were compared from source.

| Rust command | Capability grant | Present |
|---|---|---|
| `app_info` | `allow-app-info` | present |
| `fetch_channel_logo` | `allow-fetch-channel-logo` | present |
| `fetch_programme_artwork` | `allow-fetch-programme-artwork` | present |
| `fetch_artwork` | `allow-fetch-artwork` | present |
| `artwork_cache_stats` | `allow-artwork-cache-stats` | present |
| `clear_artwork_cache` | `allow-clear-artwork-cache` | present |
| `retry_failed_artwork` | `allow-retry-failed-artwork` | present |
| `load_local_media_artwork` | `allow-load-local-media-artwork` | present |
| `post_metadata` | `allow-post-metadata` | present |
| `save_metadata_credentials` | `allow-save-metadata-credentials` | present |
| `load_metadata_credentials` | `allow-load-metadata-credentials` | present |
| `load_podcast_profile` | `allow-load-podcast-profile` | present |
| `save_podcast_profile` | `allow-save-podcast-profile` | present |
| `clear_podcast_profile` | `allow-clear-podcast-profile` | present |
| `load_media_server_tokens` | `allow-load-media-server-tokens` | present |
| `save_media_server_tokens` | `allow-save-media-server-tokens` | present |
| `clear_metadata_credentials` | `allow-clear-metadata-credentials` | present |
| `connect_xtream` | `allow-connect-xtream` | present |
| `refresh_xtream` | `allow-refresh-xtream` | present |
| `load_xtream_catalogue` | `allow-load-xtream-catalogue` | present |
| `xtream_series_details` | `allow-xtream-series-details` | present |
| `xtream_artwork` | `allow-xtream-artwork` | present |
| `disconnect_xtream` | `allow-disconnect-xtream` | present |
| `is_xtream_connected` | `allow-is-xtream-connected` | present |
| `open_xtream_stream` | `allow-open-xtream-stream` | present |
| `open_xtream_catchup` | `allow-open-xtream-catchup` | present |
| `open_m3u_catchup` | `allow-open-m3u-catchup` | present |
| `dvr_get_recordings` | `allow-dvr-get-recordings` | present |
| `dvr_start_recording` | `allow-dvr-start-recording` | present |
| `dvr_stop_recording` | `allow-dvr-stop-recording` | present |
| `dvr_schedule_recording` | `allow-dvr-schedule-recording` | present |
| `dvr_cancel_recording` | `allow-dvr-cancel-recording` | present |
| `dvr_delete_recording` | `allow-dvr-delete-recording` | present |
| `dvr_protect_recording` | `allow-dvr-protect-recording` | present |
| `dvr_open_recording` | `allow-dvr-open-recording` | present |
| `dvr_get_rules` | `allow-dvr-get-rules` | present |
| `dvr_save_rule` | `allow-dvr-save-rule` | present |
| `dvr_delete_rule` | `allow-dvr-delete-rule` | present |
| `dvr_get_config` | `allow-dvr-get-config` | present |
| `dvr_save_config` | `allow-dvr-save-config` | present |
| `dvr_get_storage_info` | `allow-dvr-get-storage-info` | present |
| `dvr_evaluate_series_rules` | `allow-dvr-evaluate-series-rules` | present |
| `test_xtream_connection` | `allow-test-xtream-connection` | present |
| `xtream_vod_details` | `allow-xtream-vod-details` | present |
| `xtream_epg` | `allow-xtream-epg` | present |
| `fetch_playlist` | `allow-fetch-playlist` | present |
| `parse_playlist_text` | `allow-parse-playlist-text` | present |
| `open_stream` | `allow-open-stream` | present |
| `close_stream` | `allow-close-stream` | present |
| `open_client_server_stream` | `allow-open-client-server-stream` | present |
| `close_client_server_stream` | `allow-close-client-server-stream` | present |
| `load_sources` | `allow-load-sources` | present |
| `save_sources` | `allow-save-sources` | present |
| `fetch_guide` | `allow-fetch-guide` | present |
| `import_guide_file` | `allow-import-guide-file` | present |
| `load_guide` | `allow-load-guide` | present |
| `guide_channels` | `allow-guide-channels` | present |
| `guide_programmes` | `allow-guide-programmes` | present |
| `remove_guide` | `allow-remove-guide` | present |
| `fetch_source_index` | `allow-fetch-source-index` | present |
| `load_source_indexes` | `allow-load-source-indexes` | present |
| `save_source_indexes` | `allow-save-source-indexes` | present |
| `test_source_connection` | `allow-test-source-connection` | present |
| `hash_parental_pin` | `allow-hash-parental-pin` | present |
| `verify_parental_pin` | `allow-verify-parental-pin` | present |
| `fetch_metadata` | `allow-fetch-metadata` | present |
| `fetch_subtitle` | `allow-fetch-subtitle` | present |
| `download_opensubtitles_file` | `allow-download-opensubtitles-file` | present |
| `fetch_feed_xml` | `allow-fetch-feed-xml` | present |
| `media_server_request` | `allow-media-server-request` | present |
| `fetch_trakt` | `allow-fetch-trakt` | present |
| `load_trakt_credentials` | `allow-load-trakt-credentials` | present |
| `save_trakt_credentials` | `allow-save-trakt-credentials` | present |
| `clear_trakt_credentials` | `allow-clear-trakt-credentials` | present |
| `check_for_updates` | `allow-check-for-updates` | present |
| `install_discovered_update` | `allow-install-discovered-update` | present |
| `restart_app` | `allow-restart-app` | present |
| `get_local_libraries` | `allow-get-local-libraries` | present |
| `save_local_library` | `allow-save-local-library` | present |
| `delete_local_library` | `allow-delete-local-library` | present |
| `scan_local_library` | `allow-scan-local-library` | present |
| `check_local_media_changes` | `allow-check-local-media-changes` | present |
| `get_local_media_catalogue` | `allow-get-local-media-catalogue` | present |
| `get_storage_volumes_info` | `allow-get-storage-volumes-info` | present |
| `select_local_media_folder` | `allow-select-local-media-folder` | present |
| `open_local_media_folder` | `allow-open-local-media-folder` | present |
| `open_local_media_stream` | `allow-open-local-media-stream` | present |
| `start_remote_server` | `allow-start-remote-server` | present |
| `stop_remote_server` | `allow-stop-remote-server` | present |
| `get_remote_server_status` | `allow-get-remote-server-status` | present |
| `update_remote_playback_state` | `allow-update-remote-playback-state` | present |
| `connect_stalker` | `allow-connect-stalker` | present |
| `load_stalker_catalogue` | `allow-load-stalker-catalogue` | present |
| `open_stalker_stream` | `allow-open-stalker-stream` | present |
| `open_stalker_vod_stream` | `allow-open-stalker-vod-stream` | present |
| `open_stalker_catchup` | `allow-open-stalker-catchup` | present |
| `get_stalker_capabilities` | `allow-get-stalker-capabilities` | present |
| `get_stalker_epg` | `allow-get-stalker-epg` | present |
| `disconnect_stalker` | `allow-disconnect-stalker` | present |
| `is_stalker_connected` | `allow-is-stalker-connected` | present |
| `start_download` | `allow-start-download` | present |
| `pause_download` | `allow-pause-download` | present |
| `resume_download` | `allow-resume-download` | present |
| `cancel_download` | `allow-cancel-download` | present |
| `delete_download` | `allow-delete-download` | present |
| `get_downloads` | `allow-get-downloads` | present |
| `discover_dlna_renderers` | `allow-discover-dlna-renderers` | present |
| `discover_google_cast` | `allow-discover-google-cast` | present |
| `start_google_cast` | `allow-start-google-cast` | present |
| `control_google_cast` | `allow-control-google-cast` | present |
| `linux_speech_available` | `allow-linux-speech-available` | present |
| `transcribe_linux_speech` | `allow-transcribe-linux-speech` | present |
| `cancel_linux_speech` | `allow-cancel-linux-speech` | present |
| `cast_dlna_media` | `allow-cast-dlna-media` | present |
| `control_dlna_playback` | `allow-control-dlna-playback` | present |
| `get_trusted_devices` | `allow-get-trusted-devices` | present |
| `revoke_trusted_device` | `allow-revoke-trusted-device` | present |
| `rename_trusted_device` | `allow-rename-trusted-device` | present |
| `get_platform_mode` | `allow-get-platform-mode` | present |
| `set_platform_mode` | `allow-set-platform-mode` | present |
| `get_audit_log` | `allow-get-audit-log` | present |
| `update_remote_channels` | `allow-update-remote-channels` | present |
| `update_remote_sources` | `allow-update-remote-sources` | present |
| `update_remote_library` | `allow-update-remote-library` | present |
| `update_remote_epg` | `allow-update-remote-epg` | present |
| `update_remote_media` | `allow-update-remote-media` | present |
| `fetch_client_server_artwork` | `allow-fetch-client-server-artwork` | present |
| `client_server_request` | `allow-client-server-request` | present |
| `client_server_sse_connect` | `allow-client-server-sse-connect` | present |
| `client_server_sse_disconnect` | `allow-client-server-sse-disconnect` | present |
| `check_local_paths_exist` | `allow-check-local-paths-exist` | present |
| `discover_kinora_servers` | `allow-discover-kinora-servers` | present |
| `cancel_setup_fetch` | `allow-cancel-setup-fetch` | present |

### Tracked application code, build, workflow and test file index

Tracked indexed file count: 717 (source, native services, scripts, tests, and workflows).

| Current tracked path |
|---|
| `.github/workflows/ci.yml` |
| `.github/workflows/docker.yml` |
| `.github/workflows/promote.yml` |
| `.github/workflows/release.yml` |
| `.github/workflows/security.yml` |
| `.github/workflows/staging.yml` |
| `.github/workflows/store-publish.yml` |
| `scripts/ci-local.sh` |
| `scripts/colour-inventory.mjs` |
| `scripts/colour-review-guard.mjs` |
| `scripts/dev-doctor.mjs` |
| `scripts/e2e/README.md` |
| `scripts/e2e/guided-tour.browser.mjs` |
| `scripts/e2e/home-hero.browser.mjs` |
| `scripts/e2e/local-book-reader.browser.mjs` |
| `scripts/e2e/material-lab.browser.mjs` |
| `scripts/e2e/setup-studio.browser.mjs` |
| `scripts/generate-changelog.cjs` |
| `scripts/generate-sbom.cjs` |
| `scripts/generate-store-manifests.mjs` |
| `scripts/generate-store-manifests.test.mjs` |
| `scripts/generate-updater-manifest.cjs` |
| `scripts/geometry-inventory.mjs` |
| `scripts/install-hooks.cjs` |
| `scripts/material-inventory.mjs` |
| `scripts/material-role-register.mjs` |
| `scripts/material-role-register.node-test.mjs` |
| `scripts/measure-native-scroll-frames.mjs` |
| `scripts/native-smoke/README.md` |
| `scripts/native-smoke/cli.test.mjs` |
| `scripts/native-smoke/make-fixtures.sh` |
| `scripts/native-smoke/performance-budget.json` |
| `scripts/native-smoke/performance-budget.mjs` |
| `scripts/native-smoke/performance-budget.test.mjs` |
| `scripts/native-smoke/run.sh` |
| `scripts/native-smoke/server.py` |
| `scripts/native-smoke/smoke.mjs` |
| `scripts/onboarding.sh` |
| `scripts/prepare-linux-speech.sh` |
| `scripts/quality-gate.sh` |
| `scripts/repo-guard.mjs` |
| `scripts/sync-version.cjs` |
| `scripts/tauri-command.mjs` |
| `scripts/third-party-notices.py` |
| `scripts/validate-version.cjs` |
| `scripts/verify-native-datasets.mjs` |
| `scripts/verify-native-gate-d9.mjs` |
| `scripts/verify-native-journey.mjs` |
| `scripts/verify-release-assets.cjs` |
| `scripts/verify-server-ecosystem.py` |
| `src-tauri/src/artwork.rs` |
| `src-tauri/src/bin/kinora_server.rs` |
| `src-tauri/src/bin/verify_updater_signature.rs` |
| `src-tauri/src/dash.rs` |
| `src-tauri/src/dlna.rs` |
| `src-tauri/src/downloader.rs` |
| `src-tauri/src/dvr.rs` |
| `src-tauri/src/fetch.rs` |
| `src-tauri/src/google_cast.rs` |
| `src-tauri/src/guides.rs` |
| `src-tauri/src/headless.rs` |
| `src-tauri/src/hls.rs` |
| `src-tauri/src/ingest.rs` |
| `src-tauri/src/lan_proxy.rs` |
| `src-tauri/src/lib.rs` |
| `src-tauri/src/linux_speech.rs` |
| `src-tauri/src/local_media.rs` |
| `src-tauri/src/m3u.rs` |
| `src-tauri/src/main.rs` |
| `src-tauri/src/metadata_vault.rs` |
| `src-tauri/src/parking.rs` |
| `src-tauri/src/pin.rs` |
| `src-tauri/src/receiver_relay.rs` |
| `src-tauri/src/remote_mcp.rs` |
| `src-tauri/src/remote_server.rs` |
| `src-tauri/src/source_index.rs` |
| `src-tauri/src/source_index_store.rs` |
| `src-tauri/src/sources.rs` |
| `src-tauri/src/stalker.rs` |
| `src-tauri/src/stream.rs` |
| `src-tauri/src/updater.rs` |
| `src-tauri/src/xmltv.rs` |
| `src-tauri/src/xtream.rs` |
| `src/App.tsx` |
| `src/components/AgeRatingBadge.css` |
| `src/components/AgeRatingBadge.test.tsx` |
| `src/components/AgeRatingBadge.tsx` |
| `src/components/AmbientScreensaver.css` |
| `src/components/AmbientScreensaver.test.tsx` |
| `src/components/AmbientScreensaver.tsx` |
| `src/components/Art.test.tsx` |
| `src/components/ArtworkDiagnosticsModal.css` |
| `src/components/ArtworkDiagnosticsModal.test.tsx` |
| `src/components/ArtworkDiagnosticsModal.tsx` |
| `src/components/ArtworkLightboxModal.css` |
| `src/components/ArtworkLightboxModal.tsx` |
| `src/components/AudioEqualizer.test.tsx` |
| `src/components/AudioNowPlayingModal.css` |
| `src/components/AudioNowPlayingModal.tsx` |
| `src/components/AudioPlayerBar.css` |
| `src/components/AudioPlayerBar.test.tsx` |
| `src/components/AudioPlayerBar.tsx` |
| `src/components/AudioVisualizer.css` |
| `src/components/AudioVisualizer.test.tsx` |
| `src/components/AudioVisualizer.tsx` |
| `src/components/BackgroundTaskCenter.css` |
| `src/components/BackgroundTaskCenter.tsx` |
| `src/components/BingeCountdownOverlay.css` |
| `src/components/BingeCountdownOverlay.test.tsx` |
| `src/components/BingeCountdownOverlay.tsx` |
| `src/components/BookReaderAppearancePersistence.test.tsx` |
| `src/components/BookReaderModal.css` |
| `src/components/BookReaderModal.test.tsx` |
| `src/components/BookReaderModal.tsx` |
| `src/components/BouquetManagerModal.css` |
| `src/components/BouquetManagerModal.test.tsx` |
| `src/components/BouquetManagerModal.tsx` |
| `src/components/Breadcrumbs.css` |
| `src/components/Breadcrumbs.tsx` |
| `src/components/BroadcastHub.css` |
| `src/components/BroadcastHub.test.tsx` |
| `src/components/BroadcastHub.tsx` |
| `src/components/CastModal.css` |
| `src/components/CastModal.test.tsx` |
| `src/components/CastModal.tsx` |
| `src/components/CatchupBrowserModal.css` |
| `src/components/CatchupBrowserModal.test.tsx` |
| `src/components/CatchupBrowserModal.tsx` |
| `src/components/CategoryDrawer.css` |
| `src/components/CategoryDrawer.test.tsx` |
| `src/components/CategoryDrawer.tsx` |
| `src/components/ChapterTicks.css` |
| `src/components/ChapterTicks.test.tsx` |
| `src/components/ChapterTicks.tsx` |
| `src/components/CollapsibleSection.css` |
| `src/components/CollapsibleSection.tsx` |
| `src/components/CollectionCoverMontage.css` |
| `src/components/CollectionCoverMontage.tsx` |
| `src/components/CollectionDialog.tsx` |
| `src/components/ContentRail.css` |
| `src/components/ContentRail.test.tsx` |
| `src/components/ContentRail.tsx` |
| `src/components/Dialog.tsx` |
| `src/components/DislikeModal.css` |
| `src/components/DislikeModal.tsx` |
| `src/components/DownloadsModal.css` |
| `src/components/DownloadsModal.test.tsx` |
| `src/components/DownloadsModal.tsx` |
| `src/components/EncryptedBackupModal.css` |
| `src/components/EncryptedBackupModal.test.tsx` |
| `src/components/EncryptedBackupModal.tsx` |
| `src/components/EpgMappingModal.css` |
| `src/components/EpgMappingModal.test.tsx` |
| `src/components/EpgMappingModal.tsx` |
| `src/components/EpgStatusModal.css` |
| `src/components/EpgStatusModal.test.tsx` |
| `src/components/EpgStatusModal.tsx` |
| `src/components/EpisodeDetailModal.css` |
| `src/components/EpisodeDetailModal.test.tsx` |
| `src/components/EpisodeDetailModal.tsx` |
| `src/components/ErrorBoundary.test.tsx` |
| `src/components/ErrorBoundary.tsx` |
| `src/components/FrontendExpansionFeatures.test.tsx` |
| `src/components/GenreArtworkSettings.css` |
| `src/components/GenreArtworkSettings.tsx` |
| `src/components/GenreCard.css` |
| `src/components/GenreCard.test.tsx` |
| `src/components/GenreCard.tsx` |
| `src/components/GuidedTourHost.css` |
| `src/components/GuidedTourHost.test.tsx` |
| `src/components/GuidedTourHost.tsx` |
| `src/components/HomeCustomizeModal.css` |
| `src/components/HomeCustomizeModal.tsx` |
| `src/components/Icon.tsx` |
| `src/components/InactivityPromptOverlay.css` |
| `src/components/InactivityPromptOverlay.test.tsx` |
| `src/components/InactivityPromptOverlay.tsx` |
| `src/components/InputControllerSettings.css` |
| `src/components/InputControllerSettings.test.tsx` |
| `src/components/InputControllerSettings.tsx` |
| `src/components/KPlayMark.tsx` |
| `src/components/LiveMosaicGrid.css` |
| `src/components/LiveMosaicGrid.test.tsx` |
| `src/components/LiveMosaicGrid.tsx` |
| `src/components/LyricsViewer.css` |
| `src/components/LyricsViewer.test.tsx` |
| `src/components/LyricsViewer.tsx` |
| `src/components/MediaCategoryPage.css` |
| `src/components/MediaCategoryPage.test.tsx` |
| `src/components/MediaCategoryPage.tsx` |
| `src/components/MediaContextMenu.tsx` |
| `src/components/MediaServerModal.css` |
| `src/components/MediaServerModal.test.tsx` |
| `src/components/MediaServerModal.tsx` |
| `src/components/Notifications.css` |
| `src/components/Notifications.test.tsx` |
| `src/components/Notifications.tsx` |
| `src/components/NumericZapHUD.css` |
| `src/components/NumericZapHUD.test.tsx` |
| `src/components/NumericZapHUD.tsx` |
| `src/components/OfflineBanner.css` |
| `src/components/OfflineBanner.tsx` |
| `src/components/OpdsCatalogModal.css` |
| `src/components/OpdsCatalogModal.tsx` |
| `src/components/PageHeader.css` |
| `src/components/PageHeader.tsx` |
| `src/components/PageHeaderSearch.test.tsx` |
| `src/components/PdfCanvasViewer.tsx` |
| `src/components/PersistentPlayerDock.css` |
| `src/components/PersistentPlayerDock.test.tsx` |
| `src/components/PersistentPlayerDock.tsx` |
| `src/components/PlayerControlHub.css` |
| `src/components/PlayerControlHub.test.tsx` |
| `src/components/PlayerControlHub.tsx` |
| `src/components/PlayerNowNextBar.css` |
| `src/components/PlayerNowNextBar.test.tsx` |
| `src/components/PlayerNowNextBar.tsx` |
| `src/components/PlayerRecoveryStage.css` |
| `src/components/PlayerRecoveryStage.test.tsx` |
| `src/components/PlayerRecoveryStage.tsx` |
| `src/components/PodcastFeedModal.css` |
| `src/components/PodcastFeedModal.test.tsx` |
| `src/components/PodcastFeedModal.tsx` |
| `src/components/ProgrammeArt.test.tsx` |
| `src/components/QuickChannelDrawer.css` |
| `src/components/QuickChannelDrawer.test.tsx` |
| `src/components/QuickChannelDrawer.tsx` |
| `src/components/QuickSearchModal.css` |
| `src/components/QuickSearchModal.test.tsx` |
| `src/components/QuickSearchModal.tsx` |
| `src/components/RatingControls.css` |
| `src/components/RatingControls.tsx` |
| `src/components/RemoteControlModal.css` |
| `src/components/RemoteControlModal.test.tsx` |
| `src/components/RemoteControlModal.tsx` |
| `src/components/RemoteHintBar.css` |
| `src/components/RemoteHintBar.test.tsx` |
| `src/components/RemoteHintBar.tsx` |
| `src/components/ResourceCard.css` |
| `src/components/ResourceCard.test.tsx` |
| `src/components/ResourceCard.tsx` |
| `src/components/ResourceDetailModal.css` |
| `src/components/ResourceDetailModal.test.tsx` |
| `src/components/ResourceDetailModal.tsx` |
| `src/components/ResourceLicenceLabel.test.tsx` |
| `src/components/SetupChecklist.css` |
| `src/components/SetupChecklist.tsx` |
| `src/components/ShareModal.css` |
| `src/components/ShareModal.test.tsx` |
| `src/components/ShareModal.tsx` |
| `src/components/Sidebar.css` |
| `src/components/Sidebar.test.tsx` |
| `src/components/Sidebar.tsx` |
| `src/components/SmartCollectionModal.css` |
| `src/components/SmartCollectionModal.test.tsx` |
| `src/components/SmartCollectionModal.tsx` |
| `src/components/SourceIndexDiscovery.tsx` |
| `src/components/StalkerServerModal.css` |
| `src/components/StalkerServerModal.test.tsx` |
| `src/components/StalkerServerModal.tsx` |
| `src/components/StreamCheckerModal.css` |
| `src/components/StreamCheckerModal.test.tsx` |
| `src/components/StreamCheckerModal.tsx` |
| `src/components/StreamTelemetry.css` |
| `src/components/StreamTelemetry.test.tsx` |
| `src/components/StreamTelemetry.tsx` |
| `src/components/StreamingComponents.tsx` |
| `src/components/SubtitleSearchModal.css` |
| `src/components/SubtitleSearchModal.test.tsx` |
| `src/components/SubtitleSearchModal.tsx` |
| `src/components/SyncPlayModal.css` |
| `src/components/SyncPlayModal.test.tsx` |
| `src/components/SyncPlayModal.tsx` |
| `src/components/TechnicalBadges.css` |
| `src/components/TechnicalBadges.tsx` |
| `src/components/Tiles.test.tsx` |
| `src/components/Tiles.tsx` |
| `src/components/TitleActions.tsx` |
| `src/components/Toast.tsx` |
| `src/components/TrailerPlayerModal.css` |
| `src/components/TrailerPlayerModal.tsx` |
| `src/components/TraktSettingsModal.css` |
| `src/components/TraktSettingsModal.test.tsx` |
| `src/components/TraktSettingsModal.tsx` |
| `src/components/UpdateNotificationBanner.css` |
| `src/components/UpdateNotificationBanner.tsx` |
| `src/components/VirtualKeyboard.css` |
| `src/components/VirtualKeyboard.test.tsx` |
| `src/components/VirtualKeyboard.tsx` |
| `src/components/VoiceSearchButton.css` |
| `src/components/VoiceSearchButton.test.tsx` |
| `src/components/VoiceSearchButton.tsx` |
| `src/components/WhatsNewModal.css` |
| `src/components/WhatsNewModal.tsx` |
| `src/components/XtreamServerModal.css` |
| `src/components/XtreamServerModal.test.tsx` |
| `src/components/XtreamServerModal.tsx` |
| `src/components/ZappingOverlay.css` |
| `src/components/ZappingOverlay.test.tsx` |
| `src/components/ZappingOverlay.tsx` |
| `src/components/design-system/Badge.tsx` |
| `src/components/design-system/Button.tsx` |
| `src/components/design-system/Card.tsx` |
| `src/components/design-system/Checkbox.tsx` |
| `src/components/design-system/CommandPalette.css` |
| `src/components/design-system/CommandPalette.test.tsx` |
| `src/components/design-system/CommandPalette.tsx` |
| `src/components/design-system/ContextMenu.css` |
| `src/components/design-system/ContextMenu.test.tsx` |
| `src/components/design-system/ContextMenu.tsx` |
| `src/components/design-system/DropdownSelect.test.tsx` |
| `src/components/design-system/DropdownSelect.tsx` |
| `src/components/design-system/Feedback.test.tsx` |
| `src/components/design-system/Feedback.tsx` |
| `src/components/design-system/Input.tsx` |
| `src/components/design-system/Modal.tsx` |
| `src/components/design-system/Primitives.tsx` |
| `src/components/design-system/Select.tsx` |
| `src/components/design-system/ShortcutsModal.css` |
| `src/components/design-system/ShortcutsModal.tsx` |
| `src/components/design-system/Tabs.tsx` |
| `src/components/design-system/Tooltip.tsx` |
| `src/components/design-system/design-system.css` |
| `src/components/design-system/design-system.test.tsx` |
| `src/components/design-system/index.ts` |
| `src/components/ui.tsx` |
| `src/data/artworkEngine.test.ts` |
| `src/data/artworkEngine.ts` |
| `src/data/catalog.ts` |
| `src/data/changelog.json` |
| `src/data/channelCategories.test.ts` |
| `src/data/channelCategories.ts` |
| `src/data/channels.ts` |
| `src/data/days.test.ts` |
| `src/data/discoveredResources.test.ts` |
| `src/data/discoveredResources.ts` |
| `src/data/genre-art.test.ts` |
| `src/data/genre-art.ts` |
| `src/data/genreArtwork.ts` |
| `src/data/genreTaxonomy.ts` |
| `src/data/lifecycle.test.ts` |
| `src/data/lifecycle.ts` |
| `src/data/mediaAssetModel.ts` |
| `src/data/mediaTaxonomy.ts` |
| `src/data/metadataProviders.test.ts` |
| `src/data/metadataProviders.ts` |
| `src/data/openCatalogue.ts` |
| `src/data/personalLibrary.ts` |
| `src/data/provenance.ts` |
| `src/data/refs.test.ts` |
| `src/data/refs.ts` |
| `src/data/sourceCompatibility.ts` |
| `src/data/sources.ts` |
| `src/data/types.ts` |
| `src/hls-light.d.ts` |
| `src/lib/analytics.test.ts` |
| `src/lib/analytics.ts` |
| `src/lib/artworkGenreRegression.test.tsx` |
| `src/lib/artworkIntegration.test.tsx` |
| `src/lib/artworkResolver.ts` |
| `src/lib/artworkSuitability.ts` |
| `src/lib/audioEnhancer.test.ts` |
| `src/lib/audioEnhancer.ts` |
| `src/lib/bingeMode.test.ts` |
| `src/lib/bingeMode.ts` |
| `src/lib/bookParser.test.ts` |
| `src/lib/bookParser.ts` |
| `src/lib/bouquetManager.test.ts` |
| `src/lib/bouquetManager.ts` |
| `src/lib/capabilities.test.ts` |
| `src/lib/capabilities.ts` |
| `src/lib/casting/manager.ts` |
| `src/lib/casting/types.ts` |
| `src/lib/changelog.test.ts` |
| `src/lib/changelog.ts` |
| `src/lib/channelRecall.test.ts` |
| `src/lib/channelRecall.ts` |
| `src/lib/channelSorting.test.ts` |
| `src/lib/channelSorting.ts` |
| `src/lib/chapters.test.ts` |
| `src/lib/chapters.ts` |
| `src/lib/cleanTitle.test.ts` |
| `src/lib/cleanTitle.ts` |
| `src/lib/clientSync.test.ts` |
| `src/lib/clientSync.ts` |
| `src/lib/clipboard.test.ts` |
| `src/lib/clipboard.ts` |
| `src/lib/commands.test.ts` |
| `src/lib/commands.ts` |
| `src/lib/crypto.ts` |
| `src/lib/dlna.test.ts` |
| `src/lib/downloader.test.ts` |
| `src/lib/downloader.ts` |
| `src/lib/edlParser.test.ts` |
| `src/lib/edlParser.ts` |
| `src/lib/encryptedBackup.test.ts` |
| `src/lib/encryptedBackup.ts` |
| `src/lib/epgFuzzy.test.ts` |
| `src/lib/epgFuzzy.ts` |
| `src/lib/featureFlags.test.ts` |
| `src/lib/featureFlags.ts` |
| `src/lib/featuredSelection.test.ts` |
| `src/lib/featuredSelection.ts` |
| `src/lib/gamepadNav.test.ts` |
| `src/lib/gamepadNav.ts` |
| `src/lib/genreClassifier.ts` |
| `src/lib/genreTaxonomy.test.ts` |
| `src/lib/geometry.test.ts` |
| `src/lib/geometry.ts` |
| `src/lib/gestures.test.ts` |
| `src/lib/gestures.ts` |
| `src/lib/globalSearchMatrix.test.ts` |
| `src/lib/globalSearchMatrix.ts` |
| `src/lib/homeFeed.test.ts` |
| `src/lib/homeFeed.ts` |
| `src/lib/htmlText.test.ts` |
| `src/lib/htmlText.ts` |
| `src/lib/inactivityGuard.test.ts` |
| `src/lib/inactivityGuard.ts` |
| `src/lib/inputManager.test.ts` |
| `src/lib/inputManager.ts` |
| `src/lib/kidsMode.test.ts` |
| `src/lib/kidsMode.ts` |
| `src/lib/languageNames.test.ts` |
| `src/lib/languageNames.ts` |
| `src/lib/library.ts` |
| `src/lib/lyrics.test.ts` |
| `src/lib/lyrics.ts` |
| `src/lib/material.test.ts` |
| `src/lib/material.ts` |
| `src/lib/mediaInteroperability.test.ts` |
| `src/lib/mediaServer/emby.ts` |
| `src/lib/mediaServer/index.ts` |
| `src/lib/mediaServer/jellyfin.ts` |
| `src/lib/mediaServer/manager.ts` |
| `src/lib/mediaServer/mediaServer.test.ts` |
| `src/lib/mediaServer/plex.ts` |
| `src/lib/mediaServer/transport.ts` |
| `src/lib/mediaServer/types.ts` |
| `src/lib/mediaSession.test.ts` |
| `src/lib/mediaSession.ts` |
| `src/lib/mediaUrl.test.ts` |
| `src/lib/mediaUrl.ts` |
| `src/lib/migrate.test.ts` |
| `src/lib/migrate.ts` |
| `src/lib/motion.test.ts` |
| `src/lib/motion.ts` |
| `src/lib/native.test.ts` |
| `src/lib/native.ts` |
| `src/lib/onboarding.test.ts` |
| `src/lib/onboarding.ts` |
| `src/lib/onboardingLearning.test.ts` |
| `src/lib/onboardingLearning.ts` |
| `src/lib/onboardingWorkflow.test.ts` |
| `src/lib/onboardingWorkflow.ts` |
| `src/lib/opds/client.test.ts` |
| `src/lib/opds/client.ts` |
| `src/lib/opds/index.ts` |
| `src/lib/opds/opds.test.ts` |
| `src/lib/opds/parser.ts` |
| `src/lib/opds/types.ts` |
| `src/lib/openSubtitles.test.ts` |
| `src/lib/openSubtitles.ts` |
| `src/lib/opml.test.ts` |
| `src/lib/opml.ts` |
| `src/lib/overhaulPerf.test.ts` |
| `src/lib/overlayFocus.ts` |
| `src/lib/playback.ts` |
| `src/lib/playerOverlayController.test.ts` |
| `src/lib/playerOverlayController.ts` |
| `src/lib/podcast/client.test.ts` |
| `src/lib/podcast/client.ts` |
| `src/lib/podcast/index.ts` |
| `src/lib/podcast/parser.ts` |
| `src/lib/podcast/podcast.test.ts` |
| `src/lib/podcast/storage.ts` |
| `src/lib/podcast/types.ts` |
| `src/lib/qrCode.test.ts` |
| `src/lib/qrCode.ts` |
| `src/lib/qualityBadges.test.ts` |
| `src/lib/qualityBadges.ts` |
| `src/lib/readerPreferences.test.ts` |
| `src/lib/readerPreferences.ts` |
| `src/lib/recommendations.ts` |
| `src/lib/reconnectController.test.ts` |
| `src/lib/reconnectController.ts` |
| `src/lib/release-pipeline.test.ts` |
| `src/lib/remoteNav.test.ts` |
| `src/lib/remoteNav.ts` |
| `src/lib/remoteServerSync.test.ts` |
| `src/lib/remoteServerSync.ts` |
| `src/lib/screenshot.test.ts` |
| `src/lib/screenshot.ts` |
| `src/lib/skipEngine.test.ts` |
| `src/lib/skipEngine.ts` |
| `src/lib/smartCollections.test.ts` |
| `src/lib/smartCollections.ts` |
| `src/lib/soundEffects.test.ts` |
| `src/lib/soundEffects.ts` |
| `src/lib/sourceCompatibility.test.ts` |
| `src/lib/sourceIndex.test.ts` |
| `src/lib/sourceIndex.ts` |
| `src/lib/stalker.test.ts` |
| `src/lib/stalker.ts` |
| `src/lib/streamChecker.test.ts` |
| `src/lib/streamChecker.ts` |
| `src/lib/streamTesting.ts` |
| `src/lib/subtitles.test.ts` |
| `src/lib/subtitles.ts` |
| `src/lib/syncPlay.test.ts` |
| `src/lib/syncPlay.ts` |
| `src/lib/theme.test.ts` |
| `src/lib/theme.ts` |
| `src/lib/time.test.ts` |
| `src/lib/time.ts` |
| `src/lib/trakt.test.ts` |
| `src/lib/trakt.ts` |
| `src/lib/trickplay.test.ts` |
| `src/lib/trickplay.ts` |
| `src/lib/typography.test.ts` |
| `src/lib/typography.ts` |
| `src/lib/updater-upgrade.test.ts` |
| `src/lib/updaterState.ts` |
| `src/lib/useArtwork.test.tsx` |
| `src/lib/useArtwork.ts` |
| `src/lib/useFocusTrap.test.tsx` |
| `src/lib/useFocusTrap.ts` |
| `src/lib/useGenreCatalogue.ts` |
| `src/lib/versioning.test.ts` |
| `src/lib/videoGeometry.test.ts` |
| `src/lib/videoGeometry.ts` |
| `src/lib/vodAggregation.test.ts` |
| `src/lib/vodAggregation.ts` |
| `src/lib/voiceAndAgent.test.ts` |
| `src/lib/voiceAndAgent.ts` |
| `src/lib/voiceCommand.test.ts` |
| `src/lib/voiceCommand.ts` |
| `src/lib/wave4Features.test.ts` |
| `src/lib/workflowSecurity.test.ts` |
| `src/lib/xtreamCatchup.test.ts` |
| `src/lib/xtreamCatchup.ts` |
| `src/lib/xtreamFallback.test.ts` |
| `src/lib/xtreamFallback.ts` |
| `src/logic.test.ts` |
| `src/main.tsx` |
| `src/screens/AddPersonalSource.test.tsx` |
| `src/screens/ArchivesScreen.tsx` |
| `src/screens/ArtworkAndShare.test.tsx` |
| `src/screens/ArtworkLibraryScreen.css` |
| `src/screens/ArtworkLibraryScreen.tsx` |
| `src/screens/AudiobooksScreen.tsx` |
| `src/screens/BooksScreen.tsx` |
| `src/screens/Browse.css` |
| `src/screens/CodecSupport.test.tsx` |
| `src/screens/CollectionMontage.test.tsx` |
| `src/screens/CultureScreen.tsx` |
| `src/screens/D91Regression.test.tsx` |
| `src/screens/DeadStreamTracking.test.tsx` |
| `src/screens/Detail.css` |
| `src/screens/DiscoverScreen.tsx` |
| `src/screens/DiscoveryFlows.test.tsx` |
| `src/screens/DocumentariesScreen.tsx` |
| `src/screens/DvrCatchup.test.tsx` |
| `src/screens/EducationScreen.tsx` |
| `src/screens/GamingScreen.tsx` |
| `src/screens/GateD9Virtualization.test.tsx` |
| `src/screens/GenreBrowseScreen.tsx` |
| `src/screens/GenreDiscovery.test.tsx` |
| `src/screens/GenreScreens.test.tsx` |
| `src/screens/GuideFlows.test.tsx` |
| `src/screens/HelpCentre.css` |
| `src/screens/HelpCentre.tsx` |
| `src/screens/Home.css` |
| `src/screens/Home.tsx` |
| `src/screens/HomeAcceptanceFunctional.test.tsx` |
| `src/screens/HomeColdLoad.test.tsx` |
| `src/screens/HomeRedesignLayout.test.tsx` |
| `src/screens/HomeTvLauncher.test.tsx` |
| `src/screens/InternationalDiscovery.test.tsx` |
| `src/screens/LanguageScreen.tsx` |
| `src/screens/Library.css` |
| `src/screens/Library.tsx` |
| `src/screens/LiveScale.test.tsx` |
| `src/screens/LiveScaleBenchmark.test.tsx` |
| `src/screens/LiveTV.css` |
| `src/screens/LiveTV.tsx` |
| `src/screens/LiveTvServerSwitching.test.tsx` |
| `src/screens/LocalMediaOnboarding.test.tsx` |
| `src/screens/LocalMediaTab.css` |
| `src/screens/LocalMediaTab.tsx` |
| `src/screens/MaterialLab.css` |
| `src/screens/MaterialLab.test.tsx` |
| `src/screens/MaterialLab.tsx` |
| `src/screens/MediaCategoryScreens.test.tsx` |
| `src/screens/MediaStreaming.css` |
| `src/screens/MovieDetail.tsx` |
| `src/screens/Movies.tsx` |
| `src/screens/MusicScreen.tsx` |
| `src/screens/NatureScienceScreen.tsx` |
| `src/screens/NewsScreen.tsx` |
| `src/screens/Persistence.test.tsx` |
| `src/screens/Player.css` |
| `src/screens/Player.tsx` |
| `src/screens/PlayerOverlayAndShortcuts.test.tsx` |
| `src/screens/PlayerPlayback.test.tsx` |
| `src/screens/PlayerSleepHud.test.tsx` |
| `src/screens/PlaylistScreens.test.tsx` |
| `src/screens/PodcastsScreen.tsx` |
| `src/screens/RadioScreen.tsx` |
| `src/screens/RealOnly.test.tsx` |
| `src/screens/Recordings.css` |
| `src/screens/Recordings.tsx` |
| `src/screens/RemindersNotify.test.tsx` |
| `src/screens/SavedSourcePlayback.test.tsx` |
| `src/screens/ScheduledRefresh.test.tsx` |
| `src/screens/Search.css` |
| `src/screens/Search.tsx` |
| `src/screens/SeriesBrowse.tsx` |
| `src/screens/SeriesDetail.tsx` |
| `src/screens/Settings.css` |
| `src/screens/Settings.tsx` |
| `src/screens/SettingsHonesty.test.tsx` |
| `src/screens/SettingsReset.test.tsx` |
| `src/screens/Setup.css` |
| `src/screens/Setup.test.tsx` |
| `src/screens/Setup.tsx` |
| `src/screens/SmartTvCorrectionsRegression.test.tsx` |
| `src/screens/SourceFlows.test.tsx` |
| `src/screens/Sources.css` |
| `src/screens/Sources.test.tsx` |
| `src/screens/Sources.tsx` |
| `src/screens/SourcesDeepLink.test.tsx` |
| `src/screens/SourcesMasterDiscovery.tsx` |
| `src/screens/SourcesPersonalTab.tsx` |
| `src/screens/SourcesTechnicalTab.tsx` |
| `src/screens/SportsScreen.tsx` |
| `src/screens/Stage4Verification.test.tsx` |
| `src/screens/StreamingCorrectionRegression.test.tsx` |
| `src/screens/ViewingHabitsTab.css` |
| `src/screens/ViewingHabitsTab.test.tsx` |
| `src/screens/ViewingHabitsTab.tsx` |
| `src/screens/VisualRegressionRecovery.test.tsx` |
| `src/screens/XtreamIntegration.test.tsx` |
| `src/screens/XtreamMoviesSeries.test.tsx` |
| `src/screens/material-lab-assets/amber-room.jpg` |
| `src/screens/material-lab-assets/blue-hour-room.jpg` |
| `src/screens/material-lab-assets/harbour-lights.jpg` |
| `src/state/bookshelf.test.ts` |
| `src/state/bookshelf.ts` |
| `src/state/channel-matching.test.ts` |
| `src/state/channel-matching.ts` |
| `src/state/customArtwork.ts` |
| `src/state/genreCustomizations.ts` |
| `src/state/guideRequests.test.ts` |
| `src/state/guideRequests.ts` |
| `src/state/guides.test.ts` |
| `src/state/guides.ts` |
| `src/state/localMedia.test.tsx` |
| `src/state/localMedia.tsx` |
| `src/state/mediaLibrary.test.tsx` |
| `src/state/mediaLibrary.ts` |
| `src/state/mediaServers.ts` |
| `src/state/opdsCatalogs.ts` |
| `src/state/playbackContext.test.tsx` |
| `src/state/playbackContext.tsx` |
| `src/state/playlists.test.ts` |
| `src/state/playlists.ts` |
| `src/state/podcastSubscriptions.native.test.ts` |
| `src/state/podcastSubscriptions.ts` |
| `src/state/profileStoreIsolation.test.tsx` |
| `src/state/profiles.test.tsx` |
| `src/state/profiles.tsx` |
| `src/state/store.test.ts` |
| `src/state/store.tsx` |
| `src/state/storePrivacy.test.tsx` |
| `src/state/updater.test.tsx` |
| `src/state/updater.tsx` |
| `src/state/userPreferences.ts` |
| `src/styles/global.css` |
| `src/styles/presentation.css` |
| `src/vite-env.d.ts` |
| `scripts/e2e/appearance-studio.browser.mjs` |
| `scripts/e2e/first-css-background-layer.mjs` |
| `scripts/e2e/first-css-background-layer.test.mjs` |
| `scripts/e2e/guide-media-books.browser.mjs` |
| `scripts/e2e/ui-widget-system.browser.mjs` |
| `scripts/native-smoke/profile-fixture.test.mjs` |
| `src-tauri/src/setup_fetch.rs` |
| `src/components/ArtworkDiagnosticsModalEnrichment.test.tsx` |
| `src/components/AudioNowPlayingModal.test.tsx` |
| `src/components/EpisodeCardArtwork.test.tsx` |
| `src/components/HomeCustomizeModal.test.tsx` |
| `src/components/OpdsCatalogModal.test.tsx` |
| `src/components/PdfCanvasViewer.test.tsx` |
| `src/components/RatingControls.test.tsx` |
| `src/lib/appearanceLooks.test.ts` |
| `src/lib/appearanceLooks.ts` |
| `src/lib/bookLimits.ts` |
| `src/screens/ArtworkLibraryScreen.test.tsx` |
| `src/screens/BooksOpdsFlow.test.tsx` |
| `src/screens/BooksScreen.test.tsx` |
| `src/screens/HelpCentre.test.tsx` |
| `src/screens/LibraryXtreamProgress.test.tsx` |
| `src/screens/RecordingsActions.test.tsx` |
| `src/screens/SearchAudiobooks.test.tsx` |
| `src/screens/SearchBookshelf.test.tsx` |
| `src/screens/SearchLocalEpisodes.test.tsx` |
| `src/screens/SearchMusicQueue.test.tsx` |
| `src/screens/SearchPersistence.test.tsx` |
| `src/screens/SearchPodcastEpisodes.test.tsx` |
| `src/screens/SeriesDetailLoading.test.tsx` |
| `src/screens/SourcesPersonalTab.test.tsx` |
| `src/screens/settings/SettingsCastingSection.tsx` |
| `src/screens/settings/SettingsPrimitives.tsx` |
| `src/screens/settings/SettingsSystemSections.tsx` |
| `src/state/uiState.test.tsx` |
| `src/state/uiState.tsx` |
