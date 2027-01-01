# Kinora TV App Master Blueprint

**Current source baseline and reviewed snapshot:** `fe07ea9bcf95f306819b50b3dc82f7c636b4a9c5` (2026-12-12)

**Application version:** `0.6.2`

**Historical master:** `61149967e8d7bdffdb1f8678fb2426a49759cbab`:`TV_APP_MASTER_BLUEPRINT.md`, 151,603 bytes; SHA-256 `df329e95fbd4f1291002b2be13a564c94bf9bdd0b3664f0e9d0f2f61397ec920`.

**Change from the former appendix snapshot `c878176bae44658aceedd9fa7ed133f1e91264a2`:** 396 commits, 592 changed tracked paths, +48,421/−8,589 text lines. Binary items are included in the path count, not line totals.

**Evidence type:** immutable Git reconstruction and source declaration checks, not browser/native, installed, measured performance, owner visual approval or provider acceptance.

## Contents

1. [Purpose and authority](#purpose-and-authority)
2. [System summary](#system-summary)
3. [Repository map](#repository-map)
4. [Startup, providers and routing](#startup-providers-and-routing)
5. [Frontend ownership](#frontend-ownership)
6. [Native boundary, network and playback](#native-boundary-network-and-playback)
7. [Native service index](#native-service-index)
8. [Persistent data and privacy boundaries](#persistent-data-and-privacy-boundaries)
9. [Media and integration boundaries](#media-and-integration-boundaries)
    - [Optional voice and agent boundary (D13)](#optional-voice-and-agent-boundary-d13)
10. [Build, test, CI and release](#build-test-ci-and-release)
11. [Current gates and unresolved evidence](#current-gates-and-unresolved-evidence)
12. [Source indexes and reproducibility](#source-indexes)
    - [Screen layout and contextual detail (C03)](#screen-layout-responsive-structure-and-contextual-detail-c03)

## Purpose and authority

This is the current codebase and system architecture index for Kinora. It replaces stale technical facts from the historical v0.6.0 blueprint while preserving that file as a dated historical source. It is an index and explanation, not a second product roadmap or an acceptance record.

The source requirements register, [programme roadmap](design/spatial-glass-programme/PROGRAMME-ROADMAP.md), release readiness record, and domain-specific ledgers keep authority in their existing scopes. The local Fedora work queue is `.local/reports/kinora-fedora-task-queue-2026-12-07.json` and is intentionally ignored by Git.

The historical `TV_APP_MASTER_BLUEPRINT.md` exists at Git commit `61149967e8d7bdffdb1f8678fb2426a49759cbab` (2026-11-26), reports application version 0.6.0, and is 17,841 words. It is not current implementation evidence. This reconstruction does not restore or edit that file.

### Evidence labels

- **CONFIRMED (source):** present at the immutable snapshot above; registration/configuration is not a runtime result.
- **INFERRED (architecture):** documented responsibility or dependency inferred from cited wiring, not an observed user/device state.
- **HISTORICAL:** a test/report covers the named earlier build and fixture only; this refresh did not rerun it.
- **UNKNOWN:** live accounts, remote policy, signing, platform behavior, accessibility and hardware without scoped current observations.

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

`src/main.tsx` imports fonts and global styles, waits for podcast-profile storage initialization, then renders `App` under React Strict Mode. The provider stack in `src/App.tsx` is `ProfileProvider` → `UIStateProvider` → `StoreProvider` → `LocalMediaProvider` → `NotificationProvider` → `BackgroundTaskProvider` → `ToastProvider` → `UpdaterProvider`. The restored Store mounts the shared PlaybackProvider before the routed UI; screen ownership remains separate from router aliases. The shared shell owns sidebar, page region, notifications, guide/remote hints, persistent audio transport, guided tour, updater and global overlays. Setup and video-player routes have shell exceptions. Route contents use Suspense and an error boundary.

The [frontend route and state census](#frontend-route-and-state-census-c02) and route table in the appended source index give exact frontend bindings and distinguish routes from conditional mounts. `/guide` redirects to `/live`; `/dev/material-lab` is registered only in development; `*` is the fallback. Routes are not equivalent to screens because aliases can share components and conditional surfaces can mount inside a route.

## Frontend ownership

- `src/state/store.tsx` is the central application state provider. It joins demonstration and saved sources, programme/guide data, preference and profile context, and specialized state hooks. It restores saved native sources before refreshing configured addresses; stream addresses remain in native-controlled paths.
- `src/state/profiles.tsx` owns profile identity and profile lifecycle. Personal media, playback progress, podcast subscriptions and other scoped state must keep the profile boundary stated by their storage key or native vault.
- `src/state/playlists.ts` and `src/state/guides.ts` own client transitions and generation tokens. Stale imports or refreshes must not overwrite newer user choices.
- `src/state/playbackContext.tsx` owns cross-screen playback state and session intent. `src/lib/playback.ts` and `src/lib/native.ts` preserve the UI/native boundary.
- `src/data/provenance.ts` distinguishes source provenance from operational capability. Resource presence or metadata alone does not mean directly playable.
- Theme, colour, geometry, typography, motion and material resolvers live in `src/lib/` and their semantic tokens in `src/styles/`. `DESIGN.md` and the Spatial Glass programme ledgers specify the design source and stage gates.

This ownership map is descriptive. A specialized store or provider remains authoritative for its own domain; no generic state rewrite is implied.

## Native boundary, network and playback

`src/lib/native.ts` is the only supported React-to-Rust bridge. It validates command responses and returns browser-safe fallbacks when Tauri is absent. Rust command declarations are maintained in `src-tauri/build.rs`; permission grants are explicit in `src-tauri/capabilities/default.json`. The exact current source compares 135 declarations, 135 handlers and 135 explicit main-capability grants; there is no name difference in these three lists.

The native guarded provider/source path goes through `src-tauri/src/fetch.rs`. It disables proxies, checks destinations and redirects, applies per-policy bounds, and avoids surfacing full URLs in errors. Parsers own format-specific validation: `m3u.rs`, `xmltv.rs`, `source_index.rs`, `xtream.rs`, `stalker.rs`, `opds` and podcast parser code. Source addresses and credentials are sensitive and must not move into generic exports, logs or webview-readable state.

For the native proxy playback path, Rust opens a bounded playback session and returns an opaque `kstream://localhost/<handle>` URI. `stream.rs` and `hls.rs` mediate and rewrite supported resources; DASH has a separate guarded rewrite path. DRM and unknown URI-bearing HLS tags fail closed. CSP in `tauri.conf.json` keeps the app origin and local stream protocol constrained.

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

The exact command index and explicit grant names are appended below with disagreements if present. This is a read-only inventory, not a substitute for `npm run guard` or hosted CI.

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

### Native IPC, data and readback census (C04)

**Native source snapshot:** `d5e0e081db72cee2f6feb4f1387425b12800bdde`. [Create TV App Blueprint C04](https://chatgpt.com/g/g-p-6ad968fe18988191bba9a4ac0137b15a/c/6aff76c3-8420-83ed-8b3a-0b8efbc43a70) describes ownership and state transitions, not a native session, security certification, permission grant or live provider test. The command index below was recounted and has exactly 135 matching declarations, registrations and explicit main-window command grants. These source checks do not verify window policy at runtime.

| Area | Current ownership or boundary | Exact source |
|---|---|---|
| Registration, permission and compliance | Desktop handler registrations, build command declarations and main-window app-command grants match by normalized command name. The plugin and event declarations are separate. Parity checks registration, not end-to-end safety or usable runtime capabilities. | [src-tauri/build.rs#L37](../src-tauri/build.rs#L37); [src-tauri/src/lib.rs#L2327](../src-tauri/src/lib.rs#L2327); [src-tauri/capabilities/default.json#L5](../src-tauri/capabilities/default.json#L5); [scripts/repo-guard.mjs#L321](../scripts/repo-guard.mjs#L321) |
| Source schema and startup | Rust serialized Saved/Loaded separate data and storage notices; Store awaits native load with timeout and adopts the parsed client model. Clean native read may prune unowned guide caches; browser fallback returns null without implying durable native read. | [src-tauri/src/sources.rs#L166](../src-tauri/src/sources.rs#L166); [src-tauri/src/sources.rs#L223](../src-tauri/src/sources.rs#L223); [src-tauri/src/lib.rs#L1434](../src-tauri/src/lib.rs#L1434); [src/lib/native.ts#L2118](../src/lib/native.ts#L2118); [src/state/store.tsx#L752](../src/state/store.tsx#L752) |
| Ordered save and recovery | Frontend serializes save requests. Rust validates, applies owner read-only policy, seals saved source addresses and replaces data with a synced atomic write. Incompatible/unreadable old files are not treated as confirmed empty; UI consumes a notice. | [src/lib/native.ts#L2135](../src/lib/native.ts#L2135); [src-tauri/src/lib.rs#L1462](../src-tauri/src/lib.rs#L1462); [src-tauri/src/sources.rs#L531](../src-tauri/src/sources.rs#L531); [src-tauri/src/sources.rs#L651](../src-tauri/src/sources.rs#L651); [src-tauri/src/sources.rs#L699](../src-tauri/src/sources.rs#L699) |
| Guide cache and generations | GuideStore owns summary data, stale-generation rejection and cache writes. Matching and request-window state are separate in the frontend; background source readback is not proof of available programmes for a given channel or day. | [src-tauri/src/guides.rs#L136](../src-tauri/src/guides.rs#L136); [src-tauri/src/guides.rs#L236](../src-tauri/src/guides.rs#L236); [src-tauri/src/guides.rs#L281](../src-tauri/src/guides.rs#L281); [src/state/store.tsx#L1046](../src/state/store.tsx#L1046) |
| Playback and transfer | Player/session owners call typed bridge methods. Native resolved streams use scoped handles and explicit cleanup; direct browser/local cases have separate boundaries. Download and recording lifecycle remain their respective supervisors, not feature flags or button state. | [src/lib/native.ts#L1887](../src/lib/native.ts#L1887); [src-tauri/src/lib.rs#L1325](../src-tauri/src/lib.rs#L1325); [src-tauri/src/downloader.rs#L413](../src-tauri/src/downloader.rs#L413); [src-tauri/src/dvr.rs#L1033](../src-tauri/src/dvr.rs#L1033) |
| State ownership | Browser preferences and identity have an explicitly active profile. Local scan/view state, native data ownership and vault-backed credential storage are different boundaries. The source listing is not proof that every native producer reports a per-profile owner. | [src/state/profiles.tsx#L437](../src/state/profiles.tsx#L437); [src/state/localMedia.tsx#L278](../src/state/localMedia.tsx#L278); [src-tauri/src/metadata_vault.rs#L195](../src-tauri/src/metadata_vault.rs#L195) |
| Error and support boundary | Bridge sanitizes a structured ingest error to safe application copy; source guards and services still own validation. Support/diagnostics policy and test coverage do not imply live service availability or independent security verification. | [src/lib/native.ts#L1409](../src/lib/native.ts#L1409); [src-tauri/src/ingest.rs#L45](../src-tauri/src/ingest.rs#L45); [src-tauri/src/fetch.rs#L466](../src-tauri/src/fetch.rs#L466) |

| Native event emitted from main registration source | Responsibility | Native sender → frontend consumer |
|---|---|---|
| `kinora:update_progress` | Native updater reports progress; acknowledgement and install success are distinct. | [src-tauri/src/lib.rs#L488](../src-tauri/src/lib.rs#L488) → [src/lib/native.ts#L2927](../src/lib/native.ts#L2927) |
| `kinora:client_sync_event` | Paired Client Sync routes incoming events through the client handler. | [src-tauri/src/lib.rs#L1411](../src-tauri/src/lib.rs#L1411) → [src/lib/clientSync.ts#L668](../src/lib/clientSync.ts#L668) |
| `kinora:remote_command` | Paired remote command event enters the app bridge; presence is not a pairing or permission grant. | [src-tauri/src/lib.rs#L1961](../src-tauri/src/lib.rs#L1961) → [src/lib/remoteServerSync.ts#L414](../src/lib/remoteServerSync.ts#L414) |
| `kinora:local_media_changed` | Local Media provider consumes change signals; scan partial/error decisions still belong to the owning state. | [src-tauri/src/lib.rs#L2181](../src-tauri/src/lib.rs#L2181) → [src/state/localMedia.tsx#L119](../src/state/localMedia.tsx#L119) |

```mermaid
sequenceDiagram
    participant UI as Store UI
    participant TS as Validated TypeScript IPC bridge
    participant IPC as Registered desktop handlers
    participant DATA as Sources and guide owners
    UI->>TS: Request saved sources at restored startup boundary
    alt browser / unavailable desktop bridge
        TS-->>UI: Browser fallback or scoped failure
    else native command registered and available
        TS->>IPC: Load sources
        IPC->>DATA: Read saved schema, migration or storage notice
        DATA-->>IPC: Readback plus optional notice
        IPC-->>TS: Typed envelope, prune cache only on clean read
        TS-->>UI: Parsed records or safe failure
        UI->>TS: Explicit validated save
        TS->>IPC: Serialized save request
        IPC->>DATA: Validate and atomically persist if writable
        DATA-->>IPC: Confirmed outcome or scoped refusal
        IPC-->>TS: Result
        TS-->>UI: Resolve save or report sanitized error
    end
```

Scope limits: registration/readback was checked in source only. The existing dedicated leads retain authority for isolated install/storage, recovery and migration execution, real provider and device coverage, and exact native release performance. No runtime or user data was read here.

## Media and integration boundaries

The current local integration assessment is `docs/INTEGRATION-CAPABILITY-MATRIX.md`, checked against source on 2026-12-05. Its scope is local code/tests and it explicitly distinguishes implementations from verified providers. Recent commits after that date require a current-source reconciliation before using the table as a complete current verdict. Existing code includes user-supplied M3U/XMLTV, Xtream and Stalker sources, user-submitted source indexes, metadata adapters, media-server adapters, RSS/Atom, OPDS, Trakt, subtitles, local media and partial Cast/DLNA/client-server flows. The matrix identifies unsupported or unverified capabilities separately.

No provider credential, third-party URL, real stream, TV receiver, microphone, store, or account was used to prepare this blueprint. These are not service-availability claims. Unlicensed official icons are not available to ship without rights. Honest source-declared labels are not equivalent to officially licensed assets or certified playback.

### Optional voice and agent boundary (D13)

Source reviewed on `80e1835f17851ec8887ac43b240abed8d908d035` and the linked Setup handoff change. This original UI requirement preserves a named local capability boundary; this is not completion of microphone hardware, external agents, or their separately tracked product work.

| Ownership | Current source behavior | Limit or separate acceptance |
|---|---|---|
| First-run and no-voice path | [Devices and controls](../src/screens/Setup.tsx) explains optional voice then links the existing named settings row. Setup itself completes or skips normally. Ordinary sidebar, typed Search, on-screen keyboard and Guide do not require a mic or AI account. | Visiting that row is not permission to listen, pair another device, or call a provider. The normal Settings return still uses the actual Setup checkpoint. |
| Explicit microphone input | [Advanced → AI & Voice Services](../src/screens/Settings.tsx) separates typed command from microphone opt-in and a separate Push-to-Talk action. [Voice manager default](../src/lib/voiceAndAgent.ts#L135) is mic Off, spoken replies Off, provider None. [Capture handler](../src/lib/voiceAndAgent.ts#L744) refuses when Off. Settings runtime probes and the optional Search button setup only select a potential provider; they do not start capture. Existing release voice-search flag defaults Off. | Native Linux x86_64 offline English requires the available backend/model; capability check is not permission or sound-output proof. Other applicable runtimes use a single-utterance Web Speech controller; the browser's speech implementation and data handling are independent of the Linux offline claim. Unsupported and permission-denied stay explicit. |
| Local commands and feedback | [Local parser and capability handoff](../src/lib/voiceAndAgent.ts#L330) and [app delegates](../src/App.tsx#L110) share Guide/query, playback, search and navigation scopes. Volume/mute/list operations use existing command paths. The [capability service](../src/lib/capabilities.ts#L159) checks caller scope and distinguishes a dispatched command from confirmed decoding/navigation/change. Readable names and typed fallback are reused, not an always-listening feature. | Original A09 owns proving exact-once current output, bound stream/client lifecycle, failed/retried/denied paths, server compatibility and separate native behavior. A source callback, callback success or accepted command is not proof of completed playback. |
| Provider fallback vs agent ingress | Existing [provider fallback](../src/lib/voiceAndAgent.ts#L786) is opt-in and only attempts a typed or transcribed input that did not parse locally and has a configured HTTPS endpoint. A response has to validate as a known intent shape before the same capability path. This is distinct from existing [native agent ingress](../src-tauri/src/remote_mcp.rs), which limits its current surface to the paired loopback role, checks a non-revoked agent capability, and separately checks playback control. Four current native tools are catalogue search, now playing, schedule and playback control. | Do not advertise generic external providers or the Local Ollama HTTP example as verified (current resolver rejects non-HTTPS); no provider credential, network service, pairing, device grants, microphone, background listener, default AI service or new menu was enabled in this handoff. Source capability availability is not a current connection or ready-to-use authentication claim. |

Source-level reconciliation keeps the existing [capability matrix](INTEGRATION-CAPABILITY-MATRIX.md) and [programme owners](design/spatial-glass-programme/PROGRAMME-ROADMAP.md) authoritative for supported providers/device expansions and acceptance, with their own permissions. Privacy default and actual user intent must be kept separate from hardware availability and AI responses. No architecture slot gives an outside agent additional access.

## Build, test, CI and release

`package.json` is the frontend version authority; Tauri and Cargo derive their version from it. `npm run doctor` is the read-only toolchain preflight. `npm run typecheck`, `npm test`, `npm run test:rust`, `npm run guard`, and `npm run test:gate` are focused or staged local checks. `scripts/native-smoke/` creates synthetic fixtures and isolated XDG profiles; it is the only permitted native smoke route for this task.

Workflow definitions are in `.github/workflows/`: `ci.yml`, `docker.yml`, `promote.yml`, `release.yml`, `security.yml`, `staging.yml`, and `store-publish.yml`. Their presence does not establish remote branch protection, environment variables, secrets, hosted success, signing, or publication. The local release workflow stages artifacts, verifies checksums/signatures, tests asset URL reachability before `latest.json`, then uploads the updater manifest last. No promotion, release, remote variable, branch, target, or artifact was changed for this task.

The full current command list is available in the generated appendix. The complete registered Rust/native commands are also listed in `src-tauri/build.rs`, handled in `src-tauri/src/lib.rs`, and granted in `src-tauri/capabilities/default.json`.

### Exact build, test and delivery census (C06)

**Build/test snapshot:** `d5e0e081db72cee2f6feb4f1387425b12800bdde`. [Create TV App Blueprint C06](https://chatgpt.com/g/g-p-6ad968fe18988191bba9a4ac0137b15a/c/6aff76c3-8420-83ed-8b3a-0b8efbc43a70) maps current declared operations, not pipeline state or permission to publish. The root maintainer guides remain [Development](../DEVELOPMENT.md), [Staging](../STAGING.md), [Docker](../DOCKER.md), [DevOps](../DEVOPS.md) and [Release](../RELEASE.md). This dated build appendix does not overwrite their other instructions.

| Area | Declared local behavior and boundary | Exact source |
|---|---|---|
| Local web toolchain | Node engines `>=22.0.0`; npm `>=10.0.0`; .nvmrc 22. `npm ci` resolves the lock; `npm run dev` is web orchestration, not a native smoke. | [package.json#L6](../package.json#L6); [package.json#L11](../package.json#L11) |
| Native platform preparation | Rust minimum 1.92 per Cargo plus rustfmt/Clippy. Linux WebKitGTK 4.1/AppIndicator/Rsvg/OpenSSL toolchain differs from macOS command-line tools and Windows desktop C++/WebView2. Listed setup instructions do not certify a platform. | [src-tauri/Cargo.toml#L9](../src-tauri/Cargo.toml#L9); [DEVELOPMENT.md#L45](../DEVELOPMENT.md#L45); [DEVELOPMENT.md#L37](../DEVELOPMENT.md#L37) |
| Commands and version | `npm run doctor` inspects the toolchain; native Tauri wrappers own build variants. `npm run version:check` validates versions and `npm run changelog:validate` checks release metadata. Base Tauri reads the package.json version. | [package.json#L37](../package.json#L37); [package.json#L18](../package.json#L18); [src-tauri/tauri.conf.json#L4](../src-tauri/tauri.conf.json#L4) |
| Configuration | Documented .env example is not a user secrets source. Local web, package, staging and Compose remain different lanes. Staging bundle ID and updater endpoint differ from base production; installation/storage isolation still needs package runtime evidence. | [DEVELOPMENT.md#L72](../DEVELOPMENT.md#L72); [src-tauri/tauri.staging.conf.json#L4](../src-tauri/tauri.staging.conf.json#L4); [src-tauri/tauri.conf.json#L5](../src-tauri/tauri.conf.json#L5) |
| Container builder | The six Dockerfile stages are frontend-base, web-dev, frontend-builder, Linux builder, server-builder and the headless server image. Web and native packaging builders have no GUI runtime contract. Builder needs the mounted CA input; app users are declared separately. | [Dockerfile#L12](../Dockerfile#L12); [Dockerfile#L65](../Dockerfile#L65); [Dockerfile#L142](../Dockerfile#L142) |
| Fixtures and headless service | Compose separates fixtures, browser frontend, build/test and headless server. The fixture server is synthetic. The headless image has a server executable and health probe; no Tauri desktop is run as a containerized product. | [docker-compose.yml#L17](../docker-compose.yml#L17); [docker-compose.yml#L131](../docker-compose.yml#L131); [docker/fixtures/Dockerfile#L35](../docker/fixtures/Dockerfile#L35); [Dockerfile#L192](../Dockerfile#L192) |
| Ordinary local gate | Repo guard, Markdown/version/changelog, TypeScript, performance/profile/CLI helper assertions, Vitest, Guide timezone checks, and Rust fmt/Clippy/tests. Gate 5 native smoke reports NOT RUN unless a debug executable, native drivers and live local web/fixture are present; this is not a forwarded PASS. | [scripts/quality-gate.sh#L25](../scripts/quality-gate.sh#L25); [scripts/quality-gate.sh#L46](../scripts/quality-gate.sh#L46); [scripts/quality-gate.sh#L79](../scripts/quality-gate.sh#L79) |
| Hook and parity differences | Pre-commit scopes checks by staged file kinds. Pre-push evaluates its development policy, then delegates full qualification to `npm run ci:local`; missing Rust, browser, resource, or dependency prerequisites fail closed. That runner invokes the CI-local chain and adds the real Chromium, P01, and fixture-only native operators. Local qualification does not replace hosted CI. | [.githooks/pre-push](../.githooks/pre-push); [scripts/local-ci.mjs](../scripts/local-ci.mjs); [scripts/ci-local.sh](../scripts/ci-local.sh); [.github/workflows/ci.yml](../.github/workflows/ci.yml) |
| Distinct test execution | Vitest discovery excludes separate native-smoke and e2e helper tests; package test separately executes the Node material-role test. Standalone Chromium drivers require prepared disposable fixtures/caller settings. Native smoke uses its own script, inputs, sample and measured gates. | [vite.config.ts#L16](../vite.config.ts#L16); [package.json#L15](../package.json#L15); [scripts/e2e/README.md#L68](../scripts/e2e/README.md#L68); [scripts/native-smoke/README.md#L20](../scripts/native-smoke/README.md#L20) |

| Workflow | Declared job IDs | Boundary | Exact source |
|---|---|---|---|
| CI | `secret-scan`, `quality-gate`, `kinora-remote-android`, `kinora-tv-android`, `docker-validation`, `package`, `native-platform-build` | Guard, credential scan, app and distro checks; native unsigned builds; separate debug Android TV and Remote artifacts, not device acceptance. | [.github/workflows/ci.yml#L1](../.github/workflows/ci.yml#L1) |
| Docker Build & GHCR Publish | `build-and-publish` | Builds and checks actual headless server startup/health before publish steps; fixtures/builder/server image declarations, not permission to publish. | [.github/workflows/docker.yml#L1](../.github/workflows/docker.yml#L1) |
| Promote Branch to Main | `promote` | Exact successful source-commit check on an eligible branch; manual dry run and automatic opt-in are separate from merge. | [.github/workflows/promote.yml#L1](../.github/workflows/promote.yml#L1) |
| Release | `dependency-readiness`, `build`, `build-android-tv`, `build-android-remote`, `publish` | Dependency readiness before desktop and separate Android build jobs. Asset checks, signatures and SBOM precede publication; updater manifest is uploaded last after asset reachability. | [.github/workflows/release.yml#L1](../.github/workflows/release.yml#L1) |
| Security & CodeQL | `codeql`, `dependency-audit` | CodeQL and scheduled dependency analysis declaration; scan configuration is not a clean result. | [.github/workflows/security.yml#L1](../.github/workflows/security.yml#L1) |
| Staging Deployment | `quality-gate`, `build-staging`, `publish-staging` | Isolated staging quality gate and four desktop jobs; no updater manifest if unsigned. Staging feed and release path distinct from production. | [.github/workflows/staging.yml#L1](../.github/workflows/staging.yml#L1) |
| Store Publish (AUR & Flathub) | `generate-manifests`, `validate-flatpak`, `publish-aur`, `publish-flathub` | Manifest generation, Flatpak validation and conditional AUR/Flathub handling; neither submission nor acceptance is established. | [.github/workflows/store-publish.yml#L1](../.github/workflows/store-publish.yml#L1) |

**Static inventory:** 33 npm script keys, 7 workflow files, 285 tracked application test/spec files under `src/`, 5 similarly named test/spec files outside it, and 17 standalone browser plus 18 CDP driver filenames under `scripts/e2e/`. These are filename/declaration counts, not tests discovered, passed or currently targeted by a CI run. Rust inline tests are not counted as files. Three timezones named by the gate cover London, New York and Auckland, not all schedule timezones.

**Not run or inferred from this census:** native/OS prerequisites on this host; dependencies actually installed; browser or native fixtures; packaged installation/physical input; signed exact staging/production comparison; GHCR/store authentication/approval/current availability; live CI outcomes or publication. The executable Rust minimum is Cargo's 1.92; use that rather than older documentation. The static Vitest heading in the gate is prose, never an authoritative test count.

## Current gates and unresolved evidence

- The 45 requirement records remain in `MASTER-REQUIREMENTS-REGISTER.json`; implementation status and acceptance status are distinct.
- The original 66 visual findings remain unavailable, unreconstructed, blocked and unaccepted. Do not substitute the 30 open local visual findings, 22 source observations or 114 KIN release issues.
- Workgroup 04 remains open pending owner and native acceptance. Release-profile measurements and any separate packaged-RPM profiles must always be tracked against their exact binary hashes without relaxing `scripts/native-smoke/performance-budget.json`. Do not start Workgroup 05 until Workgroup 04 is accepted.
- Record native, browser and hardware checks against their own exact candidate and fixture; passing historical evidence is not current runtime approval.
- The saved issue worksheet is dated 2026-12-02, not a live issue tracker read. The original-chat file notes that oldest pages from three conversations were not verified.
- Current code review, test output, generated screenshots, browser evidence, native evidence, owner approval and independent acceptance are separate evidence classes.

### Risk and staged delivery crosswalk (C07)

**Evidence map snapshot:** `039d0b47fcfe84127d3d60fb9063086e96fb5217`. [Create TV App Blueprint C07](https://chatgpt.com/g/g-p-6ad968fe18988191bba9a4ac0137b15a/c/6aff76c3-8420-83ed-8b3a-0b8efbc43a70) asks for measured risks and staged recommendations without inventing a second roadmap. The programme [roadmap](design/spatial-glass-programme/PROGRAMME-ROADMAP.md), [defect register](design/spatial-glass-programme/DEFECT-REGISTER.md), [current original dispositions](release/v0.6.2-275-row-disposition.md), and [technical capability matrix](INTEGRATION-CAPABILITY-MATRIX.md) own status. The crosswalk is representative by engineering risk family; it does not replace any individual task, infer unrecovered observations, update dates, or certify a release.

| Order | Existing IDs | User impact and source confidence | Focused mitigation and regression gate | Evidence owner |
|---|---|---|---|---|
| Immediate | 062/C14, 067/P04.5, 073/S36.1 | Historical native workload: Workgroup 04 was partially measured; an isolated 10k channel/136k programme run exceeded both peak and route readiness. A later original 067 receipt reports passing peaks on a different unsigned binary. Neither establishes current package/resource results or a material root cause. | Rerun the unchanged budget with exact binary/profile and documented environment. Measure startup, Live navigation, day and source changes, alongside active media. Separate harness selector failure from runtime failure. | [docs/design/spatial-glass-programme/WORKGROUP-04-MATERIAL-IMPLEMENTATION-REPORT.md#L35](../docs/design/spatial-glass-programme/WORKGROUP-04-MATERIAL-IMPLEMENTATION-REPORT.md#L35); [docs/release/v0.6.2-275-row-disposition.md#L279](../docs/release/v0.6.2-275-row-disposition.md#L279); [docs/release/v0.6.2-275-row-disposition.md#L284](../docs/release/v0.6.2-275-row-disposition.md#L284); [docs/release/v0.6.2-275-row-disposition.md#L290](../docs/release/v0.6.2-275-row-disposition.md#L290); [docs/release/v0.6.2-native-guide.md#L73](../docs/release/v0.6.2-native-guide.md#L73) |
| Immediate | 080/D05, 089/S18.3, 098/P13 | Guide request and task-readback correctness affect what users will safely do next. Browser and synthetic evidence preserve distinctions between incomplete, failed and empty only for the listed operations. No generalized provider, scheduled job ownership or concurrent transfer guarantee. | Keep retained readback honest, never enable action on unconfirmed data, prove readback/retry/cancel and profile boundaries on owned paths. Reuse existing task center; avoid parallel stores. | [docs/release/v0.6.2-275-row-disposition.md#L297](../docs/release/v0.6.2-275-row-disposition.md#L297); [docs/release/v0.6.2-275-row-disposition.md#L306](../docs/release/v0.6.2-275-row-disposition.md#L306); [docs/release/v0.6.2-275-row-disposition.md#L315](../docs/release/v0.6.2-275-row-disposition.md#L315); [src/state/store.tsx#L1046](../src/state/store.tsx#L1046) |
| Immediate | KUI-HDR-001, 210/S35.1 | Settings remains 4285 lines by immutable file count, not a cause of a visual defect by itself. Existing shared header correction has partial viewport and focus evidence. Split ownership only with existing semantic components and no changes to profile persistence or navigation semantics. | Model local state and layout boundaries; test resize, visibility, keyboard, sticky controls and disposable profile transfer. Do not use module size or one capture as a release gate. | [docs/design/spatial-glass-programme/DEFECT-REGISTER.md#L33](../docs/design/spatial-glass-programme/DEFECT-REGISTER.md#L33); [docs/release/v0.6.2-275-row-disposition.md#L426](../docs/release/v0.6.2-275-row-disposition.md#L426); [src/screens/Settings.tsx#L359](../src/screens/Settings.tsx#L359) |
| Short | 077/B05, 096/P09, 107/D12 | Overlay input and focus occupy the same route space as a live decoder. Earlier reproduced PageDown retune is corrected for Programme dialog; other overlay/input states are not accepted. Browser sources establish behavior, not actual remote or controller input. | Preserve exact decoder and physical/keyboard ownership in native close/reopen/restore checks; pair current browser motion/safe-area cases with actual physical tests where required. | [docs/release/v0.6.2-275-row-disposition.md#L294](../docs/release/v0.6.2-275-row-disposition.md#L294); [docs/release/v0.6.2-275-row-disposition.md#L313](../docs/release/v0.6.2-275-row-disposition.md#L313); [docs/release/v0.6.2-275-row-disposition.md#L324](../docs/release/v0.6.2-275-row-disposition.md#L324) |
| Short | 085/P15.2, Workgroup 04→05, 194/S12.2 | Visual preference/material role and asset claims require distinct provenance and approval. A browser fallback screenshot is not compositing evidence, and an entry listed as artwork does not establish legal provenance. The recorded workgroup dependency is not lifted by this reference. | Treat role visual quality, matrix with reduced effects, provider metadata and actual rights as separate evidence. Compare real production states and preserve independent decision gates before broad rollout. | [docs/release/v0.6.2-275-row-disposition.md#L302](../docs/release/v0.6.2-275-row-disposition.md#L302); [docs/release/v0.6.2-275-row-disposition.md#L410](../docs/release/v0.6.2-275-row-disposition.md#L410); [docs/design/spatial-glass-programme/PROGRAMME-ROADMAP.md#L86](../docs/design/spatial-glass-programme/PROGRAMME-ROADMAP.md#L86) |
| Long | 070/S22.1, 071/S23.1, 099/P16, 106/B08 | Native decode and source ownership, OS installation/signed updates and physical product support require different evidence. Existing platform offerings, compile passes and guarded routes cannot prove installed refresh/output, casting, native aids, or another service. | Engage an authorized operator for each available platform, validate exact runtime and rollback boundary under its own requirements, then track provider/physical limitations through owner-approved evidence. | [docs/release/v0.6.2-275-row-disposition.md#L287](../docs/release/v0.6.2-275-row-disposition.md#L287); [docs/release/v0.6.2-275-row-disposition.md#L288](../docs/release/v0.6.2-275-row-disposition.md#L288); [docs/release/v0.6.2-275-row-disposition.md#L316](../docs/release/v0.6.2-275-row-disposition.md#L316); [docs/release/v0.6.2-275-row-disposition.md#L323](../docs/release/v0.6.2-275-row-disposition.md#L323) |

The ordering is a recommendation for evidence and dependencies, not new scope, deferral or an implementation permission. The reusable front-end, backend, build, and full source indexes are in this existing Blueprint; the older master report is retained as historical. Current-source inspection, dated measurements and as-yet unmeasured platforms are different evidence classes. No gate, test, benchmark, package, remote, appearance approval or milestone status is implied by this map.

## Source indexes

**CONFIRMED (source)** means extracted from immutable `git show SHA:path`, `git ls-tree`, graph ancestry and tracked manifest declarations, not the working directory, a live service, a package build or a UI test. This snapshot uses Python 3.11+ standard-library Git/JSON/TOML parsing. Counts serve the listed scopes only. A single path or command can still have multiple states and prerequisites; these inventories do not prove implementation of every mode. For visual, security, compatibility and platform scope use the dedicated programme reports linked above.

### Frontend route and state census (C02)

**Frontend source snapshot:** `2635462c4dfb4023a7a927ceba4560ab7c08f567`. This subsection and the route index below refresh the frontend bindings only; other inventories retain the baseline stated at the top. Scope: [Create TV App Blueprint, C02](https://chatgpt.com/g/g-p-6ad968fe18988191bba9a4ac0137b15a/c/6aff76c3-8420-83ed-8b3a-0b8efbc43a70) as recovered in the programme backlog: actual startup/router/providers/state hooks, public routes/subroutes, reusable and conditional mount families and their events; not screenshots or hardware proof.

| State family | Ownership, conditions and event flow | Exact source |
|---|---|---|
| Cold startup | Root exists; wait for podcast initialization to settle; StrictMode then mounts React. Store restoration shows status, then mounts PlaybackProvider around routed children. | [src/main.tsx#L12](../src/main.tsx#L12); [src/state/store.tsx#L2440](../src/state/store.tsx#L2440) |
| Provider chain | BrowserRouter → Profile → UIState → Store → restored Playback → LocalMedia → Notification → BackgroundTask → Toast → Updater → Shell. Hooks do not introduce second routes. | [src/App.tsx#L1124](../src/App.tsx#L1124); [src/state/playbackContext.tsx#L1250](../src/state/playbackContext.tsx#L1250) |
| First run / previous session | Active eligible profile on Home can be offered Setup once per launch. Completed Setup can restore an ordinary last route; neither Setup nor Player gets saved as last route. | [src/App.tsx#L650](../src/App.tsx#L650); [src/lib/onboarding.ts#L173](../src/lib/onboarding.ts#L173) |
| Responsive global chrome | Sidebar receives open/onClose and mounts outside Setup/full Player. Desktop collapse, mobile drawer, and TV data-mode are app states, not routes. | [src/components/Sidebar.tsx#L435](../src/components/Sidebar.tsx#L435); [src/styles/global.css#L1220](../src/styles/global.css#L1220) |
| Layout and user input | Shell theme, density and mode come from prefs; remote hints require TV or the configured relevant input, and no competing full-window/overlay state. | [src/App.tsx#L940](../src/App.tsx#L940); [src/state/uiState.tsx#L334](../src/state/uiState.tsx#L334) |
| Route loading/error/empty | Path-keyed ErrorBoundary and Suspense RouteSkeleton wrap registered routes. Route fallback and local StateBlock empty branches are not interchangeable. | [src/App.tsx#L959](../src/App.tsx#L959); [src/components/design-system/Feedback.tsx#L199](../src/components/design-system/Feedback.tsx#L199) |
| Navigation and sidebar overlays | Palette, shortcut modal and paired Remote have independent state, owner onClose and saved focus; an ambient idle mode is feature/playing gated. | [src/App.tsx#L1052](../src/App.tsx#L1052); [src/App.tsx#L1100](../src/App.tsx#L1100) |
| Notifications and tours | What’s New is keyed to profile; automatic release notice must be safe, support quiet return and stay out of Setup. GuidedTourHost renders controlled help independently. | [src/App.tsx#L295](../src/App.tsx#L295); [src/App.tsx#L1070](../src/App.tsx#L1070) |
| Downloads / persistent transport | Downloads modal is profile-keyed; Kids Mode blocks offline start. Books go to Books, audio to media library after video stops, and supported video goes to /watch. Persistent audio’s track/transport callbacks mount outside Setup and full video. | [src/App.tsx#L1078](../src/App.tsx#L1078); [src/App.tsx#L1031](../src/App.tsx#L1031) |
| Runtime input callbacks | Input source/config events update hints. Tune events resolve ID/number/name then choose /watch or /live; this table documents wiring, not capture or physical input acceptance. | [src/App.tsx#L479](../src/App.tsx#L479); [src/App.tsx#L564](../src/App.tsx#L564) |
| Settings presentation bindings | Preference/media query changes supply semantic theme/material/geometry/type/motion values and CSS data attributes, not duplicate routes. | [src/App.tsx#L399](../src/App.tsx#L399); [src/lib/material.ts#L197](../src/lib/material.ts#L197) |

The next table groups route registrations by actual rendered owner/state family; aliases are kept individually in the exact route index. It describes the named source and boundaries, not exhaustive acceptance of every branch inside each owner.

| Route/state family | Routes | Owner and state | Navigation / action boundary | Representative current binding |
|---|---|---|---|---|
| Home companion, preference and entry routing | `/` | Authored/configured/sample content remain distinct; Home hosts scoped companion controls rather than another URL. | Closing Home panel is owned by Home; shell session restoration is a separate startup action. | [src/screens/Home.tsx#L1233](../src/screens/Home.tsx#L1233) |
| Discovery | `/discover`, `/genres` | Shares DiscoverScreen; URL search params and local search state own the browsing result. | Use route query state; genre paths go to their own route family. | [src/screens/DiscoverScreen.tsx#L35](../src/screens/DiscoverScreen.tsx#L35) |
| Genre browsing | `/genres/:genreId`, `/genres/:genreId/:subgenreId` | Genre/subgenre are mounted by the same component; sort and URL query move within the family. | Changing sort and search changes the projection, not playback. | [src/screens/GenreBrowseScreen.tsx#L47](../src/screens/GenreBrowseScreen.tsx#L47) |
| Guide and alias | `/live`, `/guide` | Guide owns live/list/grid, separate drawer and selection state, with category, catch-up, mapping and status surfaces. Alias replaces history with /live. | Group change is Guide state; tuning/playback routes through explicit action, not the status queried by the programme. | [src/screens/LiveTV.tsx#L892](../src/screens/LiveTV.tsx#L892) |
| Guide agenda | `/live/whats-on`, `/live/now-next` | One WhatsOn component; explicit nowNext prop changes agenda mode. Scope uses URL query; source coverage can be incomplete and is not equivalent to no programmes. | Changing scope stays in the agenda; programme details use existing programme UI. | [src/screens/WhatsOn.tsx#L132](../src/screens/WhatsOn.tsx#L132) |
| DVR | `/recordings` | Readback independently supplies scheduled/active/saved and failure states; confirmation owns pending removal. | Playback clicks resolve recording refs; stop/cancel/protect/delete are separate actions, not route mounts. | [src/screens/Recordings.tsx#L260](../src/screens/Recordings.tsx#L260) |
| Film browse | `/movies` | BrowseTabs and empty-title handling consume profile/source catalogue state. | Browse filters in URL do not mount a film detail or start playback. | [src/screens/Movies.tsx#L112](../src/screens/Movies.tsx#L112) |
| Film detail | `/movies/:id` | Uses route ID to choose applicable provider/local/sample branches; details and trailer have distinct pending and overlay states. | Detail tab, trailer, collection or download act on resolved item; not a universal movie stream. | [src/screens/MovieDetail.tsx#L41](../src/screens/MovieDetail.tsx#L41) |
| TV series browse | `/series`, `/tv-shows` | Two browse routes share one component and use URL filter state. | Browse routes link to matching detail and episode paths. | [src/screens/SeriesBrowse.tsx#L104](../src/screens/SeriesBrowse.tsx#L104) |
| TV series detail and episode aliases | `/series/:id`, `/series/:id/episode/:epId`, `/tv-shows/:id`, `/tv-shows/:id/episode/:epId` | ID and optional episode params feed one owner; local and server branches have their own season/episode/loading states. | Episode modal/selection and explicit play are not route aliases to the Player. | [src/screens/SeriesDetail.tsx#L37](../src/screens/SeriesDetail.tsx#L37) |
| Radio | `/radio` | MediaCategoryPage is specialized by station handling and optional custom input. | Custom station form and explicit Play own tuning. | [src/screens/RadioScreen.tsx#L48](../src/screens/RadioScreen.tsx#L48) |
| Music | `/music` | Music wraps shared category projection and scopes its own library/deep-link state. | URL query and compact cards render music UI; supported playback is separate. | [src/screens/MusicScreen.tsx#L75](../src/screens/MusicScreen.tsx#L75) |
| Podcasts | `/podcasts` | Subscribed feed library and optional discovery share the surface; feed/input states are local, subscription storage uses the active profile. | Subscribe, OPML import/export and episode playback are distinct actions. | [src/screens/PodcastsScreen.tsx#L79](../src/screens/PodcastsScreen.tsx#L79) |
| Audiobooks | `/audiobooks` | MediaCategoryPage composes AudiobookFeedShelf; book query is passed as requestedBookId. | Book deep-link is shelf selection, not proof of available playback. | [src/screens/AudiobooksScreen.tsx#L41](../src/screens/AudiobooksScreen.tsx#L41) |
| Documentaries | `/documentaries` | Owned film/series shelves, not an interchangeable static directory. | Local query filters shelf projections; separate stable film/series keys. | [src/screens/DocumentariesScreen.tsx#L79](../src/screens/DocumentariesScreen.tsx#L79) |
| Shared specialist category structure | `/education`, `/culture`, `/gaming`, `/nature-science`, `/language`, `/archives` | Each route binds a separate wrapper/category and optional hero/featured data; MediaCategoryPage distinguishes direct media from discovery. | Cards, filters and conditionals are shared; no assumption that listed sources are playable. | [src/components/MediaCategoryPage.tsx#L36](../src/components/MediaCategoryPage.tsx#L36) |
| News | `/news` | Shared category projection also embeds NewsFeedPanel. | Feed panel is inside the route, not a different outlet. | [src/screens/NewsScreen.tsx#L34](../src/screens/NewsScreen.tsx#L34) |
| Sports | `/sports` | Shared category projection embeds the feed panel in sports mode. | The sports prop controls that panel, not global shell or a dedicated player. | [src/screens/SportsScreen.tsx#L19](../src/screens/SportsScreen.tsx#L19) |
| Books | `/books` | Bookshelf, downloaded item, local import/reader and OPDS catalogue states coexist; reader is conditional and not a top-level route. | Local open, edition acquisition and OPDS pagination have different handlers. | [src/screens/BooksScreen.tsx#L144](../src/screens/BooksScreen.tsx#L144) |
| Search | `/search` | URL query and route state own multiple actual result types. | Input/result keyboard handlers act on current query/result without proving provider availability. | [src/screens/Search.tsx#L1111](../src/screens/Search.tsx#L1111) |
| Library and collections | `/library` | One route holds filters/tabs, detail sheet and nested collection dialogs. | Changing the open collection/sort/select mode is local/URL state; media actions can leave the route. | [src/screens/Library.tsx#L819](../src/screens/Library.tsx#L819) |
| Artwork aliases | `/artwork`, `/manage/artwork` | Two route entries use one ArtworkLibraryScreen; Library can also embed it on its Artwork tab, default false. | Replace/removal use artwork-owned actions, not another URL. | [src/screens/ArtworkLibraryScreen.tsx#L160](../src/screens/ArtworkLibraryScreen.tsx#L160) |
| Sources | `/sources` | Sources UI uses URL params plus source-owned playlist/detail and refresh state. | Open a source or change source category without claiming a connection. Separate AddSource is under /sources/add. | [src/screens/Sources.tsx#L529](../src/screens/Sources.tsx#L529) |
| Sources add | `/sources/add` | AddSource is a distinct export in the same module and route; setup & provider inputs stay in their assigned workflow. | Route entry renders the actual add owner; it is not an alias to Sources. | [src/screens/Sources.tsx#L1159](../src/screens/Sources.tsx#L1159) |
| Settings and section aliases | `/settings`, `/settings/:section` | Optional section param and search query select current settings view/highlight; the reusable Settings region has its own label. | Open a settings subsection via router; settings mutations remain in component/state owners. | [src/screens/Settings.tsx#L360](../src/screens/Settings.tsx#L360) |
| Full player | `/watch/:ref` | Opaque route ref admits item resolution; drawer and modal state are separate, and the Shell suppresses regular sidebar. | QuickChannelDrawer, SubtitleSearchModal, SyncPlayModal and CastModal are conditional playback peripherals. | [src/screens/Player.tsx#L4074](../src/screens/Player.tsx#L4074) |
| Setup | `/setup` | Active profile, saved workflow path, completed steps and compact welcome query select scope; recovery is explicit. | Easy/Advanced/checkpoint actions live in Setup; sample action routes separately. | [src/screens/Setup.tsx#L212](../src/screens/Setup.tsx#L212) |
| Help and guided recovery | `/help` | Help owns links and standalone progress; Shell hosts the always-mounted guided tour controller. | Leaving through guide link is separate from completed/skipped tour status. | [src/screens/HelpCentre.tsx#L102](../src/screens/HelpCentre.tsx#L102) |
| Dev-only Material Lab | `/dev/material-lab` | Source registration and lazy import are gated by DEV; it is not a production diagnostics surface. | Lab owns imported configuration validation. | [src/screens/MaterialLab.tsx#L89](../src/screens/MaterialLab.tsx#L89) |
| Unmatched route | `*` | User-readable fallback, distinct from route error safety and loading. | Back to Home is explicit navigation. | [src/App.tsx#L1113](../src/App.tsx#L1113) |

```mermaid
flowchart TD
    Root["main.tsx: wait for podcast storage to settle"] --> Providers["StrictMode and App providers: Router, Profile, UIState, Store"]
    Providers --> Restore{"Store restored"}
    Restore -->|No| Status["Restore status"]
    Status --> Restore
    Restore -->|Yes| Playback["Shared PlaybackProvider; remaining providers and Shell"]
    Playback --> Entry{"Opening an ordinary route"}
    Entry -->|Eligible first-run Home| Setup["Setup: workflow by active profile"]
    Entry -->|Completed setup at Home with prior ordinary route| Last["Restore last eligible route"]
    Entry -->|Explicit route or no eligible redirect| Region["Route region"]
    Last --> Region
    Playback --> Chrome["Sidebar / persistent audio except Setup and full Player"]
    Region -->|Pending| Pending["Path-owned RouteSkeleton"]
    Region -->|Thrown error| Error["Path-owned ErrorBoundary"]
    Region -->|Matched / not found| Actual["Registered view or fallback"]
    Actual --> Action{"User action"}
    Action -->|Local UI| Local["Owned modal, drawer, popover or preference"]
    Action -->|Navigation| Region
    Action -->|Explicit playback reference| Player["Player or persistent transport; capability still checked"]
```

### Route index

| Route | Mounted element / explicit props | Source module | Classification | Route binding |
|---|---|---|---|---|
| `/` | `Home` | [src/screens/Home.tsx#L685](../src/screens/Home.tsx#L685) | Production | [src/App.tsx#L962](../src/App.tsx#L962) |
| `/discover` | `DiscoverScreen` | [src/screens/DiscoverScreen.tsx#L34](../src/screens/DiscoverScreen.tsx#L34) | Production | [src/App.tsx#L963](../src/App.tsx#L963) |
| `/genres` | `DiscoverScreen` | [src/screens/DiscoverScreen.tsx#L34](../src/screens/DiscoverScreen.tsx#L34) | Production | [src/App.tsx#L964](../src/App.tsx#L964) |
| `/genres/:genreId` | `GenreBrowseScreen` | [src/screens/GenreBrowseScreen.tsx#L31](../src/screens/GenreBrowseScreen.tsx#L31) | Production | [src/App.tsx#L965](../src/App.tsx#L965) |
| `/genres/:genreId/:subgenreId` | `GenreBrowseScreen` | [src/screens/GenreBrowseScreen.tsx#L31](../src/screens/GenreBrowseScreen.tsx#L31) | Production | [src/App.tsx#L966](../src/App.tsx#L966) |
| `/live` | `LiveTV` | [src/screens/LiveTV.tsx#L91](../src/screens/LiveTV.tsx#L91) | Production | [src/App.tsx#L967](../src/App.tsx#L967) |
| `/live/whats-on` | `WhatsOn` | [src/screens/WhatsOn.tsx#L32](../src/screens/WhatsOn.tsx#L32) | Production | [src/App.tsx#L968](../src/App.tsx#L968) |
| `/live/now-next` | `WhatsOn nowNext` | [src/screens/WhatsOn.tsx#L32](../src/screens/WhatsOn.tsx#L32) | Production | [src/App.tsx#L969](../src/App.tsx#L969) |
| `/guide` | `Navigate to="/live" replace` | [src/App.tsx#L970](../src/App.tsx#L970) | Redirect | [src/App.tsx#L970](../src/App.tsx#L970) |
| `/recordings` | `Recordings` | [src/screens/Recordings.tsx#L85](../src/screens/Recordings.tsx#L85) | Production | [src/App.tsx#L971](../src/App.tsx#L971) |
| `/movies` | `Movies` | [src/screens/Movies.tsx#L101](../src/screens/Movies.tsx#L101) | Production | [src/App.tsx#L972](../src/App.tsx#L972) |
| `/movies/:id` | `MovieDetail` | [src/screens/MovieDetail.tsx#L35](../src/screens/MovieDetail.tsx#L35) | Production | [src/App.tsx#L973](../src/App.tsx#L973) |
| `/series` | `SeriesBrowse` | [src/screens/SeriesBrowse.tsx#L87](../src/screens/SeriesBrowse.tsx#L87) | Production | [src/App.tsx#L974](../src/App.tsx#L974) |
| `/series/:id` | `SeriesDetail` | [src/screens/SeriesDetail.tsx#L36](../src/screens/SeriesDetail.tsx#L36) | Production | [src/App.tsx#L975](../src/App.tsx#L975) |
| `/series/:id/episode/:epId` | `SeriesDetail` | [src/screens/SeriesDetail.tsx#L36](../src/screens/SeriesDetail.tsx#L36) | Production | [src/App.tsx#L976](../src/App.tsx#L976) |
| `/tv-shows` | `SeriesBrowse` | [src/screens/SeriesBrowse.tsx#L87](../src/screens/SeriesBrowse.tsx#L87) | Production | [src/App.tsx#L977](../src/App.tsx#L977) |
| `/tv-shows/:id` | `SeriesDetail` | [src/screens/SeriesDetail.tsx#L36](../src/screens/SeriesDetail.tsx#L36) | Production | [src/App.tsx#L978](../src/App.tsx#L978) |
| `/tv-shows/:id/episode/:epId` | `SeriesDetail` | [src/screens/SeriesDetail.tsx#L36](../src/screens/SeriesDetail.tsx#L36) | Production | [src/App.tsx#L979](../src/App.tsx#L979) |
| `/radio` | `RadioScreen` | [src/screens/RadioScreen.tsx#L12](../src/screens/RadioScreen.tsx#L12) | Production | [src/App.tsx#L980](../src/App.tsx#L980) |
| `/music` | `MusicScreen` | [src/screens/MusicScreen.tsx#L14](../src/screens/MusicScreen.tsx#L14) | Production | [src/App.tsx#L981](../src/App.tsx#L981) |
| `/podcasts` | `PodcastsScreen` | [src/screens/PodcastsScreen.tsx#L23](../src/screens/PodcastsScreen.tsx#L23) | Production | [src/App.tsx#L982](../src/App.tsx#L982) |
| `/audiobooks` | `AudiobooksScreen` | [src/screens/AudiobooksScreen.tsx#L8](../src/screens/AudiobooksScreen.tsx#L8) | Production | [src/App.tsx#L983](../src/App.tsx#L983) |
| `/documentaries` | `DocumentariesScreen` | [src/screens/DocumentariesScreen.tsx#L38](../src/screens/DocumentariesScreen.tsx#L38) | Production | [src/App.tsx#L984](../src/App.tsx#L984) |
| `/education` | `EducationScreen` | [src/screens/EducationScreen.tsx#L9](../src/screens/EducationScreen.tsx#L9) | Production | [src/App.tsx#L985](../src/App.tsx#L985) |
| `/news` | `NewsScreen` | [src/screens/NewsScreen.tsx#L5](../src/screens/NewsScreen.tsx#L5) | Production | [src/App.tsx#L986](../src/App.tsx#L986) |
| `/sports` | `SportsScreen` | [src/screens/SportsScreen.tsx#L4](../src/screens/SportsScreen.tsx#L4) | Production | [src/App.tsx#L987](../src/App.tsx#L987) |
| `/books` | `BooksScreen` | [src/screens/BooksScreen.tsx#L33](../src/screens/BooksScreen.tsx#L33) | Production | [src/App.tsx#L988](../src/App.tsx#L988) |
| `/culture` | `CultureScreen` | [src/screens/CultureScreen.tsx#L4](../src/screens/CultureScreen.tsx#L4) | Production | [src/App.tsx#L989](../src/App.tsx#L989) |
| `/gaming` | `GamingScreen` | [src/screens/GamingScreen.tsx#L4](../src/screens/GamingScreen.tsx#L4) | Production | [src/App.tsx#L990](../src/App.tsx#L990) |
| `/nature-science` | `NatureScienceScreen` | [src/screens/NatureScienceScreen.tsx#L4](../src/screens/NatureScienceScreen.tsx#L4) | Production | [src/App.tsx#L991](../src/App.tsx#L991) |
| `/language` | `LanguageScreen` | [src/screens/LanguageScreen.tsx#L4](../src/screens/LanguageScreen.tsx#L4) | Production | [src/App.tsx#L992](../src/App.tsx#L992) |
| `/archives` | `ArchivesScreen` | [src/screens/ArchivesScreen.tsx#L4](../src/screens/ArchivesScreen.tsx#L4) | Production | [src/App.tsx#L993](../src/App.tsx#L993) |
| `/search` | `Search` | [src/screens/Search.tsx#L142](../src/screens/Search.tsx#L142) | Production | [src/App.tsx#L994](../src/App.tsx#L994) |
| `/library` | `Library` | [src/screens/Library.tsx#L71](../src/screens/Library.tsx#L71) | Production | [src/App.tsx#L995](../src/App.tsx#L995) |
| `/artwork` | `ArtworkLibraryScreen` | [src/screens/ArtworkLibraryScreen.tsx#L95](../src/screens/ArtworkLibraryScreen.tsx#L95) | Production | [src/App.tsx#L996](../src/App.tsx#L996) |
| `/manage/artwork` | `ArtworkLibraryScreen` | [src/screens/ArtworkLibraryScreen.tsx#L95](../src/screens/ArtworkLibraryScreen.tsx#L95) | Production | [src/App.tsx#L997](../src/App.tsx#L997) |
| `/sources` | `Sources` | [src/screens/Sources.tsx#L70](../src/screens/Sources.tsx#L70) | Production | [src/App.tsx#L998](../src/App.tsx#L998) |
| `/sources/add` | `AddSource` | [src/screens/Sources.tsx#L1159](../src/screens/Sources.tsx#L1159) | Production | [src/App.tsx#L999](../src/App.tsx#L999) |
| `/settings` | `Settings` | [src/screens/Settings.tsx#L359](../src/screens/Settings.tsx#L359) | Production | [src/App.tsx#L1000](../src/App.tsx#L1000) |
| `/settings/:section` | `Settings` | [src/screens/Settings.tsx#L359](../src/screens/Settings.tsx#L359) | Production | [src/App.tsx#L1001](../src/App.tsx#L1001) |
| `/watch/:ref` | `Player` | [src/screens/Player.tsx#L174](../src/screens/Player.tsx#L174) | Production | [src/App.tsx#L1002](../src/App.tsx#L1002) |
| `/setup` | `Setup` | [src/screens/Setup.tsx#L66](../src/screens/Setup.tsx#L66) | Production | [src/App.tsx#L1003](../src/App.tsx#L1003) |
| `/help` | `HelpCentre` | [src/screens/HelpCentre.tsx#L75](../src/screens/HelpCentre.tsx#L75) | Production | [src/App.tsx#L1004](../src/App.tsx#L1004) |
| `/dev/material-lab` | `MaterialLab` | [src/screens/MaterialLab.tsx#L135](../src/screens/MaterialLab.tsx#L135) | Development only | [src/App.tsx#L1005](../src/App.tsx#L1005) |
| `*` | `NotFound` | [src/App.tsx#L1113](../src/App.tsx#L1113) | Fallback | [src/App.tsx#L1006](../src/App.tsx#L1006) |

45 route declarations: 1 development only, 1 fallback, 42 production, 1 redirect. Conditional modal/state rendering is outside this route count.

### Screen layout, responsive structure and contextual detail (C03)

**CONFIRMED (source), `7cbd2444c3738b49911aab86106bf5d1b55fa4e3`.** This is the [Create TV App Blueprint C03](https://chatgpt.com/g/g-p-6ad968fe18988191bba9a4ac0137b15a/c/6aff76c3-8420-83ed-8b3a-0b8efbc43a70) CSS/component reconstruction, not the similarly numbered onboarding kit. For each registered screen, follow the linked component tree and authored rules below. Declarations describe their branch, not a claim that a later specificity/token override cannot win. A redirect has no layout. Conditional overlays do not count as extra routes.

#### Shared baseline and responsive reproduction

- [Global mount authority](../src/App.tsx#L950): one Sidebar plus `main` for normal routes, with ordinary route loading and error boundaries; no Sidebar in Setup or full Player. At [desktop shell](../src/styles/global.css#L1383), two page tracks are `var(--side-w) minmax(0, 1fr)`, safe-area padding and dynamic viewport height are explicit. The [mobile CSS branch](../src/styles/global.css#L2204) becomes one track at up to 760px, opening the separate sidebar drawer rather than reserving a second permanent track. [Collapsed/sidebar state](../src/components/Sidebar.css#L55) and [header/main and tab rows](../src/components/PageHeader.css#L16) are shared chrome; a compact Settings category selector is not another global Sidebar.
- [Shared page box](../src/styles/global.css#L1421) uses 100% width, a theme/page max capped by `--page-max-w`, `--gutter` padding and measured audio safe space. [Presentation type/roles](../src/styles/presentation.css#L143) applies body and heading scales, metadata typography and tokens rather than pixel-identical output across Appearance. [Standard focus](../src/styles/global.css#L1360) uses `--focus` plus a 2px offset; dedicated [TV focus rules](../src/styles/global.css#L1240) and [forced-colours fallback](../src/styles/global.css#L1213) are separate. [Optical role fallback and contrast](../src/styles/global.css#L1311) and role layers set backgrounds, borders and elevation; [Card hover/focus affordance](../src/styles/global.css#L1863) affects playable-card chrome, not the existence of a stream. Typography, labels, icons and outlines inherit semantic headings, icon/components and material preferences from linked sources; styles in an unmounted branch are not visual evidence.
- For a current measured comparison: record actual shell/main/screen bounding rectangles, width, scroll widths, current view/mode and effective appearance at 1440 and 1024 desktop, 390 portrait, 667 short landscape; record closed/open/closed overlay sequence with input/focus. For Setup, deliberate TV layout (1080p and 4K authored viewport) and active playback are separate from native hardware. Use known browser fixture paths for library/source/video; don't substitute built-in demo with a claim of a real source. When one state's layout differs, compare its actual tracked selector and focus role rather than forcing the same composition.

#### Guide and Movies contextual detail: permanent 360px track is not current

- **Historical:** `b3f4adcb50caab93f4366bcf70f71ccf45a7d27d` removed the permanent 360px contextual-detail column in the old layout. Subsequent `f210ed911077a566ed777f2a76ac1a5a1244ff33` restores a title-specific navigation path and removes the sole positive Movies Quick Look selection setter with the old wrapper. Source proof for that historical intent is not a fresh rendered approval.
- **Guide today:** [selected programme widget inset](../src/screens/LiveTV.tsx#L330) reports 420px to `UIState` as a floating-widget avoidance metric, not a CSS page track. [shared UI inset publication](../src/state/uiState.tsx#L285) feeds [floating dock only](../src/components/PersistentPlayerDock.css#L30); no main width declaration uses that inset. The [native Dialog receives top-layer showModal](../src/components/Dialog.tsx#L22) uses the actual `dialog.sheet` (up to 540px, dynamically full height) over a non-reflowing route; the underlying timetable still derives its 184/248/312px channel sizing role from [measurement and zoom](../src/screens/LiveTV.tsx#L563), limits it at up to 640px and maps cells by duration. Control-toolbar and short landscape override are separate ([bounded short landscape](../src/screens/LiveTV.css#L1932)). Do not confuse 420px overlay avoidance, 540px sheet width and the historic 360px permanent column.
- **Movies today:** [Movies browse main](../src/screens/MediaStreaming.css#L976): measured state starts from an authored `display:block; width:100%` wrapper plus the shared gutter, not a second grid track. [legacy Quick Look markup](../src/screens/MediaStreaming.css#L997) is fixed at 380px, offscreen while closed and 100% wide under 760px; all present `setSelectedMovie(...)` callers set `null`. Its CSS/JSX can remain mounted without being a live Quick Look or affecting main flow. Title cards navigate to actual MovieDetail; its two internal semantic content columns do not reserve empty space on Movies browse. Artwork inspector is a different overlay in that route and must not be misreported as Quick Look. Preserve current full canvas and document dead branch; restoring Quick Look is not asserted by this source audit.
- **Evidence split:** existing reports capture individual layouts/interactions on earlier checkpoints. These declarations are reproducible source, not computed viewport geometry. Use the existing exact C03 operator to verify current real Guide sheet width/focus with canvas unchanged, current Movies browse-to-title interaction and separate Film artwork overlay, plus Settings/Sources; remaining theme/capability/niche conditional branches still require their own runtime proof before claiming a universal UI QA pass.

#### Screen-by-screen source matrix

Aliases share the same renderer only where the route binding actually points to it. Linked local selectors describe the authored first match; repeated rules are cited explicitly rather than silently resolving breakpoint precedence. Each card/region's nested DOM is in the linked renderer.

| Actual declared route(s) | Render owner and conditional layout | Representative CSS geometry and state anchors |
|---|---|---|
| `/` | [`Home`](../src/screens/Home.tsx#L685). Cinematic hero, rails and conditional Live & Library companion; not an extra fixed layout column. | [`.home-layout-container`](../src/screens/Home.css#L607): `display: flex; width: 100%; max-width: var(--page-max-w, 1920px); padding: 12px var(--gutter, 24px) 48px`; [`.home-side-hub`](../src/screens/Home.css#L989): `display: flex; position: fixed; height: 100vh; height: 100dvh` (later rules [L1486](../src/screens/Home.css#L1486)) |
| `/discover`, `/genres` | [`DiscoverScreen`](../src/screens/DiscoverScreen.tsx#L34). Discovery header/filters and genre cards; both aliases remain one rendered screen. | [`.discover-screen .discover-content`](../src/screens/Browse.css#L30): `padding: 0 var(--gutter) 48px`; [`.discover-genre-grid`](../src/screens/Browse.css#L40): `display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: clamp(12px, 2vw, 24px)` |
| `/genres/:genreId`, `/genres/:genreId/:subgenreId` | [`GenreBrowseScreen`](../src/screens/GenreBrowseScreen.tsx#L31). Separate genre/subgenre path values share backdrop hero and scoped ranked result grid. | [`.genre-browse-screen .genre-hero-banner`](../src/screens/Browse.css#L56): `min-height: clamp(224px, 24vw, 330px); border-radius: var(--geometry-radius-structural, var(--r-l))`; [`.genre-browse-screen .genre-browse-content`](../src/screens/Browse.css#L59): `padding: 0 var(--gutter) 60px` |
| `/live` | [`LiveTV`](../src/screens/LiveTV.tsx#L91). Native Guide shell, measured timeline width, virtual row window, sticky channel identity; category and programme overlays do not allocate another main track. Alternate Cards and filtering/empty have different conditional branches. | [`.main.is-live-page:has(.guide-scroll)`](../src/screens/LiveTV.css#L18): `display: flex; height: 100dvh; min-height: 0; overflow: hidden`; [`.guide-channel`](../src/screens/LiveTV.css#L840): `display: flex; position: sticky; height: 100%; width: var(--col-w)`; [`dialog.sheet[open]`](../src/styles/global.css#L2051): `display: flex; height: 100vh; height: 100dvh; width: min(540px, 100vw)` |
| `/live/whats-on`, `/live/now-next` | [`WhatsOn`](../src/screens/WhatsOn.tsx#L32). One agenda with topic/date or explicit Now & Next; standalone programme action opens the shared Details sheet. | [`.whats-on-tools`](../src/screens/WhatsOn.css#L19): `display: grid; grid-template-columns: minmax(128px, max-content) minmax(122px, max-content) minmax(180px, 1fr); gap: 10px; align-items: end` (later rules [L169](../src/screens/WhatsOn.css#L169)); [`.whats-on-item`](../src/screens/WhatsOn.css#L61): `display: grid; grid-template-columns: minmax(92px, max-content) minmax(0, 1fr) minmax(82px, 15ch) max-content; padding: 8px 4px; gap: 8px 14px` (later rules [L173](../src/screens/WhatsOn.css#L173)); [`.now-next-station`](../src/screens/WhatsOn.css#L80): `display: grid; grid-template-columns: minmax(120px, .8fr) repeat(2, minmax(0, 1fr)); padding: 12px 4px; gap: 10px 18px` (later rules [L157](../src/screens/WhatsOn.css#L157)) |
| `/guide` | [`Navigate`](../src/App.tsx#L970). History-replacing redirect to Live TV; this route has no independent visual layout. | Not mounted; uses the destination’s layout. |
| `/recordings` | [`Recordings`](../src/screens/Recordings.tsx#L85). DVR status/quota, filter and recording cards; delete/rules/diagnostics mount scoped overlays and do not replace the app shell. | [`.recordings-screen`](../src/screens/Recordings.css#L1): `display: flex; width: 100%; max-width: 1440px; gap: 16px` (later rules [L416](../src/screens/Recordings.css#L416)); [`.recordings-grid`](../src/screens/Recordings.css#L151): `display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: 16px` |
| `/movies` | [`Movies`](../src/screens/Movies.tsx#L101). Cinema browsing and genres use title-card links/current full-width canvas. The historical selected-movie Quick Look is fixed markup but not presently reachable. | [`.movies-smarttv-layout`](../src/screens/MediaStreaming.css#L976): `display: block; position: relative; width: 100%; padding: 0 var(--gutter, 24px) 40px`; [`.movies-side-panel`](../src/screens/MediaStreaming.css#L997): `display: flex; position: fixed; width: 380px; max-width: calc(100vw - 32px)` (later rules [L1052](../src/screens/MediaStreaming.css#L1052)) |
| `/movies/:id` | [`MovieDetail`](../src/screens/MovieDetail.tsx#L35). Actual resolved title route; poster/title metadata and distinct detail body, with separate artwork/Trailer overlay and explicit playback. | [`.detail-hero-layout`](../src/screens/Detail.css#L77): `display: flex; width: 100%; gap: 28px; align-items: flex-end`; [`.detail-body`](../src/screens/Detail.css#L223): `display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(300px, 1fr); padding: 24px var(--gutter) 0; gap: clamp(28px, 4vw, 64px)` |
| `/series`, `/tv-shows` | [`SeriesBrowse`](../src/screens/SeriesBrowse.tsx#L87). Same Series/TV Shows visual owner; cinematic rail and card roles vary by content and filters. | [`.streaming-page`](../src/screens/MediaStreaming.css#L5): `display: flex; min-height: 100vh; min-height: 100dvh; background: var(--bg, #08090b)`; [`.streaming-hero`](../src/screens/MediaStreaming.css#L112): `display: flex; position: relative; height: clamp(460px, 52vh, 600px); min-height: clamp(460px, 52vh, 600px)` (later rules [L844](../src/screens/MediaStreaming.css#L844)) |
| `/series/:id`, `/series/:id/episode/:epId`, `/tv-shows/:id`, `/tv-shows/:id/episode/:epId` | [`SeriesDetail`](../src/screens/SeriesDetail.tsx#L36). All four series/episode routes share title/detail CSS; season/episode state and EpisodeDetailModal are conditional, not permanent app columns. | [`.detail-hero-layout`](../src/screens/Detail.css#L77): `display: flex; width: 100%; gap: 28px; align-items: flex-end`; [`.detail-body`](../src/screens/Detail.css#L223): `display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(300px, 1fr); padding: 24px var(--gutter) 0; gap: clamp(28px, 4vw, 64px)`; [`.detail-tabs-bar`](../src/screens/Detail.css#L188): `display: flex; padding: 16px var(--gutter) 6px; gap: 10px; align-items: center` |
| `/radio` | [`RadioScreen`](../src/screens/RadioScreen.tsx#L12). Station browse/selection and custom entry use this route; listening identity/status is not the expanded audio visualiser surface. | [`.radio-browse`](../src/screens/RadioScreen.css#L7): `display: flex; gap: 12px 24px; align-items: center; justify-content: space-between`; [`.radio-listening`](../src/screens/RadioScreen.css#L33): `display: flex; gap: 12px 20px; align-items: center; justify-content: space-between` |
| `/music` | [`MusicScreen`](../src/screens/MusicScreen.tsx#L14). Category cards plus actual local-music source, track, album and playlist actions; persistent audio has independent overlay geometry. | [`.local-music-panel`](../src/screens/LocalMusic.css#L1): `padding: 1rem; border-radius: var(--radius-lg, 1rem); background: var(--surface-2); min-width: 0`; [`.local-music-track-actions`](../src/screens/LocalMusic.css#L96): `display: flex; gap: 0.5rem; align-items: center`; [`.media-resources-grid.variant-compact`](../src/components/MediaCategoryPage.css#L285): `grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr))` |
| `/podcasts` | [`PodcastsScreen`](../src/screens/PodcastsScreen.tsx#L23). Custom spoken-audio header and subscription/episode-search/queue branches use the shared category budget; native-feed unavailable copy is not a synthetic episode. | [`.media-hero-content`](../src/components/MediaCategoryPage.css#L83): `display: flex; position: relative; max-width: 720px; gap: 6px`; [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/audiobooks` | [`AudiobooksScreen`](../src/screens/AudiobooksScreen.tsx#L8). Custom spoken-word header with independently sized book, chapter and bookmark operations. | [`.audiobook-shelf`](../src/screens/AudiobookFeedShelf.css#L1): `padding: 1rem; border-radius: var(--radius-lg, 1rem); background: var(--surface-2); min-width: 0`; [`.audiobook-shelf-actions > div`](../src/screens/AudiobookFeedShelf.css#L24): `max-width: 30rem; flex: 1 1 16rem; min-width: 0`; [`.media-resources-grid.variant-compact`](../src/components/MediaCategoryPage.css#L285): `grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr))` |
| `/documentaries` | [`DocumentariesScreen`](../src/screens/DocumentariesScreen.tsx#L38). Purpose-built library/search and separate documentary film/series shelves; no feed-as-film layout. | [`.documentary-intro`](../src/screens/DocumentariesScreen.css#L7): `display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: clamp(18px, 4vw, 48px); gap: clamp(20px, 4vw, 64px)` (later rules [L84](../src/screens/DocumentariesScreen.css#L84)); [`.documentary-shelf-grid`](../src/screens/DocumentariesScreen.css#L63): `display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 142px), 1fr)); gap: clamp(12px, 2vw, 22px)` |
| `/education` | [`EducationScreen`](../src/screens/EducationScreen.tsx#L9). Shared category contract plus separate lesson shelf; actual saved and unsupported lesson states retain their action boundaries. | [`.education-lessons`](../src/screens/EducationScreen.css#L1): `display: grid; gap: var(--space-4, 16px)`; [`.education-lessons__card`](../src/screens/EducationScreen.css#L16): `display: flex; gap: var(--space-3, 12px); align-items: center; justify-content: space-between` (later rules [L40](../src/screens/EducationScreen.css#L40)); [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/news` | [`NewsScreen`](../src/screens/NewsScreen.tsx#L5). Shared route region with News-specific hero then editorial publisher feed desk; read/connection feedback stays distinct. | [`.media-hero-content`](../src/components/MediaCategoryPage.css#L83): `display: flex; position: relative; max-width: 720px; gap: 6px`; [`.news-feed-panel`](../src/screens/NewsFeedPanel.css#L1): `padding: 1rem; border-radius: var(--radius-lg, 1rem); background: var(--surface-2); min-width: 0`; [`.news-feed-toolbar select`](../src/screens/NewsFeedPanel.css#L21): `width: min(100%, 22rem)` |
| `/sports` | [`SportsScreen`](../src/screens/SportsScreen.tsx#L4). Sports publisher/feed desk precedes directory hero; only owned feed reports are results, no implied video. | [`.news-feed-panel`](../src/screens/NewsFeedPanel.css#L1): `padding: 1rem; border-radius: var(--radius-lg, 1rem); background: var(--surface-2); min-width: 0`; [`.media-hero-banner`](../src/components/MediaCategoryPage.css#L62): `position: relative; padding: 22px 26px; border-radius: 18px; background: linear-gradient(135deg, var(--surface-2), var(--surface))` (later rules [L302](../src/components/MediaCategoryPage.css#L302)) |
| `/books` | [`BooksScreen`](../src/screens/BooksScreen.tsx#L33). Stored bookshelf and edition actions coexist with category/OPDS discovery. Actual Reader opens as a conditional overlay with separate fullscreen surface; neither is a page column. | [`.bookshelf-grid`](../src/screens/Bookshelf.css#L20): `display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); padding: 0; gap: 0.45rem`; [`.bookshelf-item-actions`](../src/screens/Bookshelf.css#L39): `display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.3rem; align-items: start`; [`.book-reader-surface`](../src/components/BookReaderModal.css#L24): `display: flex; min-height: 0; color: inherit; flex: 1` |
| `/culture` | [`CultureScreen`](../src/screens/CultureScreen.tsx#L4). Culture wraps the same category shell/cards with its own category identity and feature list, not a CSS fork. | [`.media-category-page`](../src/components/MediaCategoryPage.css#L1): `display: flex; gap: 16px`; [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/gaming` | [`GamingScreen`](../src/screens/GamingScreen.tsx#L4). Gaming uses the shared shell/cards with a separate category on the same layout contract; presence is not playable capability. | [`.media-category-page`](../src/components/MediaCategoryPage.css#L1): `display: flex; gap: 16px`; [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/nature-science` | [`NatureScienceScreen`](../src/screens/NatureScienceScreen.tsx#L4). Nature & Science uses shared directory/content grouping; the nature route is not a live-video confirmation. | [`.media-category-page`](../src/components/MediaCategoryPage.css#L1): `display: flex; gap: 16px`; [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/language` | [`LanguageScreen`](../src/screens/LanguageScreen.tsx#L4). Language uses shared hero/grid with its own filter/category input; no dedicated custom renderer implied. | [`.media-category-page`](../src/components/MediaCategoryPage.css#L1): `display: flex; gap: 16px`; [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/archives` | [`ArchivesScreen`](../src/screens/ArchivesScreen.tsx#L4). Archives uses shared categorised result geometry and specific archive selection; an archive provider alone is not a result item. | [`.media-category-page`](../src/components/MediaCategoryPage.css#L1): `display: flex; gap: 16px`; [`.media-resources-grid`](../src/components/MediaCategoryPage.css#L279): `display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--card-gap, 16px)` |
| `/search` | [`Search`](../src/screens/Search.tsx#L142). Idle suggested/recent two-column area versus bounded primary results and type scope. Search query/empty/pending and autocomplete are meaningfully different. | [`.search-idle`](../src/screens/Search.css#L96): `display: grid; grid-template-columns: 1fr 1.4fr; gap: clamp(24px, 4vw, 56px)` (later rules [L147](../src/screens/Search.css#L147)); [`.results`](../src/screens/Search.css#L123): `display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 10px` (later rules [L148](../src/screens/Search.css#L148)) |
| `/library` | [`Library`](../src/screens/Library.tsx#L72). One route with collection/rating/analytics/local-media tab states; filters and selections own local controls, not a separate Movie filter lane. | [`.lib-toolbar`](../src/screens/Library.css#L2): `display: flex; gap: 12px 20px; align-items: center; justify-content: space-between`; [`.item-grid`](../src/screens/Library.css#L16): `display: grid; grid-template-columns: repeat(auto-fill, minmax(clamp(220px, 18vw, 300px), 1fr)); gap: 16px`; [`.collection-cards`](../src/screens/Library.css#L22): `display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px` |
| `/artwork`, `/manage/artwork` | [`ArtworkLibraryScreen`](../src/screens/ArtworkLibraryScreen.tsx#L95). Two route aliases plus embedded Library tab; editor/modal display separate from artwork results pages. | [`.artwork-library-page`](../src/screens/ArtworkLibraryScreen.css#L3): `display: flex; padding: 0 var(--gutter, 24px) 64px; gap: 24px`; [`.artwork-grid`](../src/screens/ArtworkLibraryScreen.css#L183): `display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 20px` |
| `/sources` | [`Sources`](../src/screens/Sources.tsx#L71). Connected and discovery workspace; main source list stays in flow while playlist detail occupies native shared sheet. | [`.source-list`](../src/screens/Sources.css#L58): `display: grid; gap: 10px`; [`.source-detail`](../src/screens/Sources.css#L95): `display: grid; gap: 22px; padding-bottom: 32px`; [`dialog.sheet[open]`](../src/styles/global.css#L2051): `display: flex; height: 100vh; height: 100dvh; width: min(540px, 100vw)` |
| `/sources/add` | [`AddSource`](../src/screens/Sources.tsx#L1166). Authorised source selection, scan/validate/review and failure live in independent form branch; not a permanent Sources side panel. | [`.page.sources`](../src/screens/Sources.css#L1): `width: 100%; max-width: 1440px; margin: 0 auto`; [`.add-form`](../src/screens/Sources.css#L204): `display: grid; gap: 20px` |
| `/settings`, `/settings/:section` | [`Settings`](../src/screens/Settings.tsx#L359). Own grouped category nav/search/trailing optional Appearance UI within main; narrow layout substitutes the section picker (not another global sidebar). | [`.settings-columns-grid`](../src/screens/Settings.css#L49): `display: grid; grid-template-columns: minmax(220px, 25%) minmax(0, 1fr); gap: 24px; align-items: start` (later rules [L820](../src/screens/Settings.css#L820), [L1310](../src/screens/Settings.css#L1310), [L1346](../src/screens/Settings.css#L1346)); [`.set-row`](../src/screens/Settings.css#L866): `display: flex; padding: 14px 4px; gap: 24px; align-items: center` (later rules [L943](../src/screens/Settings.css#L943)) |
| `/watch/:ref` | [`Player`](../src/screens/Player.tsx#L174). Window-filling playback surface with optional measured control/broadcast layers and drawers; excludes regular global Sidebar. | [`.player`](../src/screens/Player.css#L2): `display: grid; position: fixed; background: #000; inset: 0` (later rules [L1677](../src/screens/Player.css#L1677)); [`.broadcast-hub`](../src/components/BroadcastHub.css#L6): `display: flex; position: absolute; width: min(880px, calc(100% - 36px)); padding: 14px 18px` (later rules [L1135](../src/components/BroadcastHub.css#L1135)); [`.broadcast-hub.is-compact`](../src/components/BroadcastHub.css#L27): `width: fit-content; max-width: min(680px, calc(100% - 32px)); padding: 10px 14px; gap: 0` (later rules [L1241](../src/components/BroadcastHub.css#L1241)) |
| `/setup` | [`Setup`](../src/screens/Setup.tsx#L66). Separate full-window shell mode; approved Welcome/TV versus Advanced Studio and measured step contents remain distinct states. | [`.shell.is-setup .main`](../src/screens/Setup.css#L9): `min-height: 100dvh; padding: 0`; [`.setup-welcome`](../src/screens/Setup.css#L212): `width: min(720px, 58vw)` (later rules [L408](../src/screens/Setup.css#L408), [L435](../src/screens/Setup.css#L435), [L514](../src/screens/Setup.css#L514)); [`.setup-studio`](../src/screens/Setup.css#L247): `display: grid; grid-template-columns: minmax(220px, 16.35vw) minmax(0, 1fr) minmax(360px, 27vw); min-height: 100dvh; width: 100%` (later rules [L347](../src/screens/Setup.css#L347), [L411](../src/screens/Setup.css#L411), [L453](../src/screens/Setup.css#L453)) |
| `/help` | [`HelpCentre`](../src/screens/HelpCentre.tsx#L75). Help index, search and filtered target actions live in route; tour guidance is an independent anchored overlay, not a permanent Help column. | [`.help-centre-content`](../src/screens/HelpCentre.css#L3): `width: min(1160px, 100%); padding: clamp(20px, 3vw, 40px) clamp(16px, 2.4vw, 32px) 56px`; [`.help-index`](../src/screens/HelpCentre.css#L103): `display: grid; gap: 19px; align-items: start`; [`.guided-tour-callout-body`](../src/components/GuidedTourHost.css#L10): `overflow: auto; max-height: max(0px, calc(var(--guided-tour-max-height, 100vh - 24px) - var(--guided-tour-inset) - var(--guided-tour-inset) - 4px))` |
| `/dev/material-lab` | [`MaterialLab`](../src/screens/MaterialLab.tsx#L135). Development-only registered lab, not installed product help or primary Appearance. Dev condition is excluded from the installed product route set. | [`.material-lab-page`](../src/screens/MaterialLab.css#L1): `display: grid; gap: 24px; padding-bottom: 52px`; [`.material-lab-card-grid`](../src/screens/MaterialLab.css#L40): `display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 14px` (later rules [L93](../src/screens/MaterialLab.css#L93)) |
| `*` | [`NotFound`](../src/App.tsx#L1113). Main route shell plus shared not-found empty block and explicit return Home; not a thrown error or spinner. | [`.page`](../src/styles/global.css#L1421): `width: 100%; max-width: var(--page-max-w, 1920px); padding: 0 var(--gutter) calc(76px + var(--audio-bar-height, 0px))`; [`.state`](../src/styles/global.css#L2116): `display: flex; width: 100%; max-width: min(520px, 100%); padding: clamp(24px, 6vw, 44px) clamp(16px, 5vw, 32px)` |

### Rust command and permission index

[Manifest declarations](../src-tauri/build.rs), [invoke handler](../src-tauri/src/lib.rs) and [main capability grant](../src-tauri/capabilities/default.json). Schema and plugin/default event grants are not counted as application commands.

| Application command | Manifest | Handler | Explicit main-capability grant |
|---|---|---|---|
| `app_info` | declared | registered | `allow-app-info` |
| `artwork_cache_stats` | declared | registered | `allow-artwork-cache-stats` |
| `cancel_download` | declared | registered | `allow-cancel-download` |
| `cancel_linux_speech` | declared | registered | `allow-cancel-linux-speech` |
| `cancel_setup_fetch` | declared | registered | `allow-cancel-setup-fetch` |
| `cast_dlna_media` | declared | registered | `allow-cast-dlna-media` |
| `check_for_updates` | declared | registered | `allow-check-for-updates` |
| `check_local_media_changes` | declared | registered | `allow-check-local-media-changes` |
| `check_local_paths_exist` | declared | registered | `allow-check-local-paths-exist` |
| `clear_artwork_cache` | declared | registered | `allow-clear-artwork-cache` |
| `clear_metadata_credentials` | declared | registered | `allow-clear-metadata-credentials` |
| `clear_podcast_profile` | declared | registered | `allow-clear-podcast-profile` |
| `clear_trakt_credentials` | declared | registered | `allow-clear-trakt-credentials` |
| `client_server_request` | declared | registered | `allow-client-server-request` |
| `client_server_sse_connect` | declared | registered | `allow-client-server-sse-connect` |
| `client_server_sse_disconnect` | declared | registered | `allow-client-server-sse-disconnect` |
| `close_client_server_stream` | declared | registered | `allow-close-client-server-stream` |
| `close_stream` | declared | registered | `allow-close-stream` |
| `connect_stalker` | declared | registered | `allow-connect-stalker` |
| `connect_xtream` | declared | registered | `allow-connect-xtream` |
| `control_dlna_playback` | declared | registered | `allow-control-dlna-playback` |
| `control_google_cast` | declared | registered | `allow-control-google-cast` |
| `delete_download` | declared | registered | `allow-delete-download` |
| `delete_local_library` | declared | registered | `allow-delete-local-library` |
| `disconnect_stalker` | declared | registered | `allow-disconnect-stalker` |
| `disconnect_xtream` | declared | registered | `allow-disconnect-xtream` |
| `discover_dlna_renderers` | declared | registered | `allow-discover-dlna-renderers` |
| `discover_google_cast` | declared | registered | `allow-discover-google-cast` |
| `discover_kinora_servers` | declared | registered | `allow-discover-kinora-servers` |
| `download_opensubtitles_file` | declared | registered | `allow-download-opensubtitles-file` |
| `dvr_bind_scheduled_sources` | declared | registered | `allow-dvr-bind-scheduled-sources` |
| `dvr_cancel_recording` | declared | registered | `allow-dvr-cancel-recording` |
| `dvr_delete_recording` | declared | registered | `allow-dvr-delete-recording` |
| `dvr_delete_rule` | declared | registered | `allow-dvr-delete-rule` |
| `dvr_evaluate_series_rules` | declared | registered | `allow-dvr-evaluate-series-rules` |
| `dvr_get_config` | declared | registered | `allow-dvr-get-config` |
| `dvr_get_recordings` | declared | registered | `allow-dvr-get-recordings` |
| `dvr_get_rules` | declared | registered | `allow-dvr-get-rules` |
| `dvr_get_storage_info` | declared | registered | `allow-dvr-get-storage-info` |
| `dvr_open_recording` | declared | registered | `allow-dvr-open-recording` |
| `dvr_protect_recording` | declared | registered | `allow-dvr-protect-recording` |
| `dvr_save_config` | declared | registered | `allow-dvr-save-config` |
| `dvr_save_rule` | declared | registered | `allow-dvr-save-rule` |
| `dvr_schedule_recording` | declared | registered | `allow-dvr-schedule-recording` |
| `dvr_start_recording` | declared | registered | `allow-dvr-start-recording` |
| `dvr_stop_recording` | declared | registered | `allow-dvr-stop-recording` |
| `fetch_artwork` | declared | registered | `allow-fetch-artwork` |
| `fetch_channel_logo` | declared | registered | `allow-fetch-channel-logo` |
| `fetch_client_server_artwork` | declared | registered | `allow-fetch-client-server-artwork` |
| `fetch_feed_xml` | declared | registered | `allow-fetch-feed-xml` |
| `fetch_guide` | declared | registered | `allow-fetch-guide` |
| `fetch_metadata` | declared | registered | `allow-fetch-metadata` |
| `fetch_playlist` | declared | registered | `allow-fetch-playlist` |
| `fetch_programme_artwork` | declared | registered | `allow-fetch-programme-artwork` |
| `fetch_source_index` | declared | registered | `allow-fetch-source-index` |
| `fetch_subtitle` | declared | registered | `allow-fetch-subtitle` |
| `fetch_trakt` | declared | registered | `allow-fetch-trakt` |
| `get_audit_log` | declared | registered | `allow-get-audit-log` |
| `get_download_storage_capacity` | declared | registered | `allow-get-download-storage-capacity` |
| `get_downloads` | declared | registered | `allow-get-downloads` |
| `get_local_libraries` | declared | registered | `allow-get-local-libraries` |
| `get_local_media_catalogue` | declared | registered | `allow-get-local-media-catalogue` |
| `get_platform_mode` | declared | registered | `allow-get-platform-mode` |
| `get_remote_server_status` | declared | registered | `allow-get-remote-server-status` |
| `get_stalker_capabilities` | declared | registered | `allow-get-stalker-capabilities` |
| `get_stalker_epg` | declared | registered | `allow-get-stalker-epg` |
| `get_storage_volumes_info` | declared | registered | `allow-get-storage-volumes-info` |
| `get_trusted_devices` | declared | registered | `allow-get-trusted-devices` |
| `guide_channels` | declared | registered | `allow-guide-channels` |
| `guide_programmes` | declared | registered | `allow-guide-programmes` |
| `hash_parental_pin` | declared | registered | `allow-hash-parental-pin` |
| `import_guide_file` | declared | registered | `allow-import-guide-file` |
| `install_discovered_update` | declared | registered | `allow-install-discovered-update` |
| `is_stalker_connected` | declared | registered | `allow-is-stalker-connected` |
| `is_xtream_connected` | declared | registered | `allow-is-xtream-connected` |
| `linux_speech_available` | declared | registered | `allow-linux-speech-available` |
| `load_guide` | declared | registered | `allow-load-guide` |
| `load_local_media_artwork` | declared | registered | `allow-load-local-media-artwork` |
| `load_media_server_tokens` | declared | registered | `allow-load-media-server-tokens` |
| `load_metadata_credentials` | declared | registered | `allow-load-metadata-credentials` |
| `load_podcast_profile` | declared | registered | `allow-load-podcast-profile` |
| `load_source_indexes` | declared | registered | `allow-load-source-indexes` |
| `load_sources` | declared | registered | `allow-load-sources` |
| `load_stalker_catalogue` | declared | registered | `allow-load-stalker-catalogue` |
| `load_trakt_credentials` | declared | registered | `allow-load-trakt-credentials` |
| `load_xtream_catalogue` | declared | registered | `allow-load-xtream-catalogue` |
| `media_server_request` | declared | registered | `allow-media-server-request` |
| `open_client_server_stream` | declared | registered | `allow-open-client-server-stream` |
| `open_local_media_folder` | declared | registered | `allow-open-local-media-folder` |
| `open_local_media_stream` | declared | registered | `allow-open-local-media-stream` |
| `open_m3u_catchup` | declared | registered | `allow-open-m3u-catchup` |
| `open_stalker_catchup` | declared | registered | `allow-open-stalker-catchup` |
| `open_stalker_stream` | declared | registered | `allow-open-stalker-stream` |
| `open_stalker_vod_stream` | declared | registered | `allow-open-stalker-vod-stream` |
| `open_stream` | declared | registered | `allow-open-stream` |
| `open_xtream_catchup` | declared | registered | `allow-open-xtream-catchup` |
| `open_xtream_stream` | declared | registered | `allow-open-xtream-stream` |
| `parse_playlist_text` | declared | registered | `allow-parse-playlist-text` |
| `pause_download` | declared | registered | `allow-pause-download` |
| `post_metadata` | declared | registered | `allow-post-metadata` |
| `refresh_xtream` | declared | registered | `allow-refresh-xtream` |
| `remove_guide` | declared | registered | `allow-remove-guide` |
| `rename_trusted_device` | declared | registered | `allow-rename-trusted-device` |
| `restart_app` | declared | registered | `allow-restart-app` |
| `resume_download` | declared | registered | `allow-resume-download` |
| `retry_failed_artwork` | declared | registered | `allow-retry-failed-artwork` |
| `revoke_trusted_device` | declared | registered | `allow-revoke-trusted-device` |
| `save_local_library` | declared | registered | `allow-save-local-library` |
| `save_media_server_tokens` | declared | registered | `allow-save-media-server-tokens` |
| `save_metadata_credentials` | declared | registered | `allow-save-metadata-credentials` |
| `save_podcast_profile` | declared | registered | `allow-save-podcast-profile` |
| `save_source_indexes` | declared | registered | `allow-save-source-indexes` |
| `save_sources` | declared | registered | `allow-save-sources` |
| `save_trakt_credentials` | declared | registered | `allow-save-trakt-credentials` |
| `scan_local_library` | declared | registered | `allow-scan-local-library` |
| `select_local_media_folder` | declared | registered | `allow-select-local-media-folder` |
| `set_platform_mode` | declared | registered | `allow-set-platform-mode` |
| `start_download` | declared | registered | `allow-start-download` |
| `start_google_cast` | declared | registered | `allow-start-google-cast` |
| `start_remote_server` | declared | registered | `allow-start-remote-server` |
| `stop_remote_server` | declared | registered | `allow-stop-remote-server` |
| `test_source_connection` | declared | registered | `allow-test-source-connection` |
| `test_xtream_connection` | declared | registered | `allow-test-xtream-connection` |
| `transcribe_linux_speech` | declared | registered | `allow-transcribe-linux-speech` |
| `update_remote_channels` | declared | registered | `allow-update-remote-channels` |
| `update_remote_epg` | declared | registered | `allow-update-remote-epg` |
| `update_remote_library` | declared | registered | `allow-update-remote-library` |
| `update_remote_media` | declared | registered | `allow-update-remote-media` |
| `update_remote_playback_state` | declared | registered | `allow-update-remote-playback-state` |
| `update_remote_sources` | declared | registered | `allow-update-remote-sources` |
| `verify_parental_pin` | declared | registered | `allow-verify-parental-pin` |
| `xtream_artwork` | declared | registered | `allow-xtream-artwork` |
| `xtream_epg` | declared | registered | `allow-xtream-epg` |
| `xtream_series_details` | declared | registered | `allow-xtream-series-details` |
| `xtream_vod_details` | declared | registered | `allow-xtream-vod-details` |

### Dependencies and build configuration

Frontend declared Node/npm requirements: `>=22.0.0` / `>=10.0.0`. Rust minimum: `1.92`; edition `2021`. npm/Cargo lockfiles and all application manifest versions are pin-read from tracked files; no installation or dependency resolution ran. Tauri, Cargo and npm lock/app declarations agree on `0.6.2`.

Desktop build mode definitions: `src-tauri/tauri.conf.json`, `src-tauri/tauri.linux-speech.conf.json`, `src-tauri/tauri.staging.conf.json`. Android generated app/Remote, container/packaging, CI definitions are present in the path index; this is not install/launch certification.

Checked workflow files: `.github/workflows/ci.yml`, `.github/workflows/docker.yml`, `.github/workflows/promote.yml`, `.github/workflows/release.yml`, `.github/workflows/security.yml`, `.github/workflows/staging.yml`, `.github/workflows/store-publish.yml`. Listing these definitions does not approve execution, publish, authorize credentials, or certify settings on GitHub.

| npm dependency | Kind | Declared | Locked root package |
|---|---|---|---|
| `@fontsource-variable/hanken-grotesk` | runtime | `^5.3.0` | `5.3.0` |
| `@fontsource-variable/outfit` | runtime | `^5.3.0` | `5.3.0` |
| `@radix-ui/react-accordion` | runtime | `^1.3.1` | `1.3.1` |
| `@radix-ui/react-context-menu` | runtime | `^2.4.1` | `2.4.1` |
| `@radix-ui/react-dialog` | runtime | `^1.3.1` | `1.3.1` |
| `@radix-ui/react-dropdown-menu` | runtime | `^2.2.1` | `2.2.1` |
| `@radix-ui/react-popover` | runtime | `^1.3.1` | `1.3.1` |
| `@radix-ui/react-select` | runtime | `^2.4.1` | `2.4.1` |
| `@radix-ui/react-switch` | runtime | `^1.4.1` | `1.4.1` |
| `@radix-ui/react-tabs` | runtime | `^1.2.1` | `1.2.1` |
| `@radix-ui/react-tooltip` | runtime | `^1.4.1` | `1.4.1` |
| `@tabler/icons-react` | runtime | `^3.53.0` | `3.55.0` |
| `@tanstack/react-virtual` | runtime | `^3.14.28` | `3.14.31` |
| `@tauri-apps/api` | runtime | `2.13.0` | `2.13.0` |
| `@tauri-apps/plugin-updater` | runtime | `^2.14.1` | `2.14.1` |
| `@ui-sdk/core` | runtime | `0.1.0-beta.13` | `0.1.0-beta.13` |
| `@ui-sdk/react` | runtime | `0.1.0-beta.13` | `0.1.0-beta.13` |
| `cmdk` | runtime | `^1.1.1` | `1.1.1` |
| `dashjs` | runtime | `5.3.0` | `5.3.0` |
| `hls.js` | runtime | `1.7.4` | `1.7.4` |
| `motion` | runtime | `^14.14.0` | `14.14.0` |
| `pdfjs-dist` | runtime | `^6.5.438` | `6.5.438` |
| `react` | runtime | `^19.3.1` | `19.3.1` |
| `react-dom` | runtime | `^19.3.1` | `19.3.1` |
| `react-router-dom` | runtime | `^7.18.7` | `7.18.7` |
| `@tauri-apps/cli` | development | `2.13.0` | `2.13.0` |
| `@types/react` | development | `^19.3.3` | `19.3.3` |
| `@types/react-dom` | development | `^19.3.0` | `19.3.0` |
| `@vitejs/plugin-react` | development | `^6.3.0` | `6.3.0` |
| `happy-dom` | development | `21.0.4` | `21.0.4` |
| `markdownlint-cli2` | development | `^0.24.2` | `0.24.2` |
| `typescript` | development | `^7.0.2` | `7.0.2` |
| `vite` | development | `^8.4.0` | `8.4.1` |
| `vitest` | development | `^5.1.2` | `5.1.2` |

| npm command | Exact declared script |
|---|---|
| `build` | `tsc -b && vite build` |
| `build:staging` | `tsc -b && vite build --mode staging` |
| `changelog:generate` | `node scripts/generate-changelog.cjs` |
| `changelog:validate` | `node scripts/generate-changelog.cjs --check` |
| `check:color-review` | `node scripts/colour-review-guard.mjs` |
| `check:colors` | `node scripts/colour-inventory.mjs --check && node scripts/colour-review-guard.mjs` |
| `ci` | `npm run ci:local` |
| `dev` | `vite` |
| `docker:down` | `docker compose down` |
| `docker:test` | `docker compose run --rm test` |
| `docker:up` | `docker compose up -d fixtures` |
| `docker:web` | `docker compose up web` |
| `doctor` | `node scripts/dev-doctor.mjs` |
| `guard` | `node scripts/repo-guard.mjs --all` |
| `guard:staged` | `node scripts/repo-guard.mjs --staged --check-untracked` |
| `hooks:install` | `node scripts/install-hooks.cjs` |
| `lint:markdown` | `markdownlint-cli2 "**/*.md" "#node_modules/**" "#**/node_modules/**" "#.local/**" "#.playwright-mcp/**" "#**/target/**" "#CHANGELOG.md"` |
| `prepare` | `node scripts/install-hooks.cjs` |
| `preview` | `vite preview` |
| `sbom` | `node scripts/generate-sbom.cjs` |
| `setup` | `bash scripts/onboarding.sh` |
| `tauri` | `tauri` |
| `tauri:build` | `node scripts/tauri-command.mjs build` |
| `tauri:build:staging` | `node scripts/tauri-command.mjs build:staging` |
| `tauri:dev` | `node scripts/tauri-command.mjs dev` |
| `tauri:dev:staging` | `node scripts/tauri-command.mjs dev:staging` |
| `test` | `vitest run --maxWorkers=4 && node --test scripts/material-role-register.node-test.mjs` |
| `test:gate` | `bash scripts/quality-gate.sh` |
| `test:perf-budget` | `node --test scripts/native-smoke/performance-budget.test.mjs` |
| `test:rust` | `cargo test --manifest-path src-tauri/Cargo.toml` |
| `typecheck` | `tsc -b` |
| `version:check` | `node scripts/validate-version.cjs` |
| `version:sync` | `node scripts/sync-version.cjs` |

| Cargo dependency scope | Package | Declared requirement |
|---|---|---|
| `dependencies` | `base64` | `0.22.1` |
| `dependencies` | `flate2` | `1` |
| `dependencies` | `getrandom` | `0.4` |
| `dependencies` | `minisign-verify` | `0.3.0` |
| `dependencies` | `oxicast` | `=0.0.5` |
| `dependencies` | `quick-xml` | `0.42` |
| `dependencies` | `reqwest` | `0.13.5` |
| `dependencies` | `resvg` | `0.50.0` |
| `dependencies` | `serde` | `1` |
| `dependencies` | `serde_json` | `1` |
| `dependencies` | `tauri` | `2.13.0` |
| `dependencies` | `tauri-plugin-updater` | `2` |
| `dependencies` | `tokio` | `1` |
| `dependencies` | `tokio-openssl` | `0.6` |
| `build-dependencies` | `tauri-build` | `2.8.0` |
| `target cfg(any(windows, target_os = "macos"))` | `openssl` | `0.10` |
| `target cfg(target_os = "android")` | `openssl` | `0.10` |
| `target cfg(all(not(windows), not(target_os = "macos"), not(target_os = "android")))` | `openssl` | `0.10` |
| `target cfg(not(windows))` | `libc` | `0.2` |

### Tracked application code, build, workflow and test file index

1,012 paths in these explicit scopes: .githooks (3), .github/workflows (7), apps (21), deploy (1), docker (2), packaging (7), root/build (10), scripts (68), src (744), src-tauri (149). Top-level product/design docs and bundled media/art use their own authoritative registries. No untracked/local settings, private files, credentials, or source/provider addresses were read.

| Tracked path | Source scope |
|---|---|
| `.env.example` | `root/build` |
| `.githooks/commit-msg` | `.githooks` |
| `.githooks/pre-commit` | `.githooks` |
| `.githooks/pre-push` | `.githooks` |
| `.github/workflows/ci.yml` | `.github/workflows` |
| `.github/workflows/docker.yml` | `.github/workflows` |
| `.github/workflows/promote.yml` | `.github/workflows` |
| `.github/workflows/release.yml` | `.github/workflows` |
| `.github/workflows/security.yml` | `.github/workflows` |
| `.github/workflows/staging.yml` | `.github/workflows` |
| `.github/workflows/store-publish.yml` | `.github/workflows` |
| `.nvmrc` | `root/build` |
| `Dockerfile` | `root/build` |
| `Makefile` | `root/build` |
| `apps/kinora-remote/README.md` | `apps` |
| `apps/kinora-remote/app/build.gradle.kts` | `apps` |
| `apps/kinora-remote/app/src/main/AndroidManifest.xml` | `apps` |
| `apps/kinora-remote/app/src/main/java/io/github/millsydotdev/kinora/remote/MainActivity.kt` | `apps` |
| `apps/kinora-remote/app/src/main/java/io/github/millsydotdev/kinora/remote/PairingQr.kt` | `apps` |
| `apps/kinora-remote/app/src/main/java/io/github/millsydotdev/kinora/remote/ReleaseUpdateChecker.kt` | `apps` |
| `apps/kinora-remote/app/src/main/java/io/github/millsydotdev/kinora/remote/RemoteRequestGate.kt` | `apps` |
| `apps/kinora-remote/app/src/main/java/io/github/millsydotdev/kinora/remote/RemoteTransport.kt` | `apps` |
| `apps/kinora-remote/app/src/main/java/io/github/millsydotdev/kinora/remote/TokenStore.kt` | `apps` |
| `apps/kinora-remote/app/src/main/res/values/styles.xml` | `apps` |
| `apps/kinora-remote/app/src/main/res/xml/update_file_paths.xml` | `apps` |
| `apps/kinora-remote/app/src/test/java/io/github/millsydotdev/kinora/remote/PairingQrTest.kt` | `apps` |
| `apps/kinora-remote/app/src/test/java/io/github/millsydotdev/kinora/remote/ReleaseUpdateCheckerTest.kt` | `apps` |
| `apps/kinora-remote/app/src/test/java/io/github/millsydotdev/kinora/remote/RemoteRequestGateTest.kt` | `apps` |
| `apps/kinora-remote/app/src/test/java/io/github/millsydotdev/kinora/remote/RemoteTransportTest.kt` | `apps` |
| `apps/kinora-remote/build.gradle.kts` | `apps` |
| `apps/kinora-remote/gradle.properties` | `apps` |
| `apps/kinora-remote/gradle/wrapper/gradle-wrapper.jar` | `apps` |
| `apps/kinora-remote/gradle/wrapper/gradle-wrapper.properties` | `apps` |
| `apps/kinora-remote/gradlew` | `apps` |
| `apps/kinora-remote/settings.gradle.kts` | `apps` |
| `deploy/kinora-server.service` | `deploy` |
| `docker-compose.yml` | `root/build` |
| `docker/fixtures/Dockerfile` | `docker` |
| `docker/fixtures/server.py` | `docker` |
| `index.html` | `root/build` |
| `package-lock.json` | `root/build` |
| `package.json` | `root/build` |
| `packaging/README.md` | `packaging` |
| `packaging/aur/.SRCINFO` | `packaging` |
| `packaging/aur/PKGBUILD` | `packaging` |
| `packaging/flathub/flathub.json` | `packaging` |
| `packaging/flathub/io.github.millsydotdev.kinora.desktop` | `packaging` |
| `packaging/flathub/io.github.millsydotdev.kinora.metainfo.xml` | `packaging` |
| `packaging/flathub/io.github.millsydotdev.kinora.yml` | `packaging` |
| `scripts/art-provenance.mjs` | `scripts` |
| `scripts/ci-local.sh` | `scripts` |
| `scripts/colour-inventory.mjs` | `scripts` |
| `scripts/colour-review-guard.mjs` | `scripts` |
| `scripts/dev-doctor.mjs` | `scripts` |
| `scripts/e2e/README.md` | `scripts` |
| `scripts/e2e/appearance-studio.browser.mjs` | `scripts` |
| `scripts/e2e/artwork-identity.cdp.mjs` | `scripts` |
| `scripts/e2e/audio-books.cdp.mjs` | `scripts` |
| `scripts/e2e/browse-screens.cdp.mjs` | `scripts` |
| `scripts/e2e/collections-surface.cdp.mjs` | `scripts` |
| `scripts/e2e/discover-genres.cdp.mjs` | `scripts` |
| `scripts/e2e/first-css-background-layer.mjs` | `scripts` |
| `scripts/e2e/first-css-background-layer.test.mjs` | `scripts` |
| `scripts/e2e/guide-media-books.browser.mjs` | `scripts` |
| `scripts/e2e/guided-tour.browser.mjs` | `scripts` |
| `scripts/e2e/help-tour.cdp.mjs` | `scripts` |
| `scripts/e2e/home-hero.browser.mjs` | `scripts` |
| `scripts/e2e/library-surface.cdp.mjs` | `scripts` |
| `scripts/e2e/library-tabs.cdp.mjs` | `scripts` |
| `scripts/e2e/live-guide.cdp.mjs` | `scripts` |
| `scripts/e2e/local-book-reader.browser.mjs` | `scripts` |
| `scripts/e2e/material-appearance.cdp.mjs` | `scripts` |
| `scripts/e2e/material-lab.browser.mjs` | `scripts` |
| `scripts/e2e/player-control-hub.cdp.mjs` | `scripts` |
| `scripts/e2e/reader-surface.cdp.mjs` | `scripts` |
| `scripts/e2e/search-surface.cdp.mjs` | `scripts` |
| `scripts/e2e/setup-flow.cdp.mjs` | `scripts` |
| `scripts/e2e/setup-matrix.cdp.mjs` | `scripts` |
| `scripts/e2e/setup-studio.browser.mjs` | `scripts` |
| `scripts/e2e/shell-settings.cdp.mjs` | `scripts` |
| `scripts/e2e/sound-opt-out.cdp.mjs` | `scripts` |
| `scripts/e2e/ui-widget-system.browser.mjs` | `scripts` |
| `scripts/e2e/visual-acceptance.cdp.mjs` | `scripts` |
| `scripts/generate-changelog.cjs` | `scripts` |
| `scripts/generate-sbom.cjs` | `scripts` |
| `scripts/generate-store-manifests.mjs` | `scripts` |
| `scripts/generate-store-manifests.test.mjs` | `scripts` |
| `scripts/generate-updater-manifest.cjs` | `scripts` |
| `scripts/geometry-inventory.mjs` | `scripts` |
| `scripts/install-hooks.cjs` | `scripts` |
| `scripts/material-inventory.mjs` | `scripts` |
| `scripts/material-role-register.mjs` | `scripts` |
| `scripts/material-role-register.node-test.mjs` | `scripts` |
| `scripts/measure-native-scroll-frames.mjs` | `scripts` |
| `scripts/native-smoke/README.md` | `scripts` |
| `scripts/native-smoke/cli.test.mjs` | `scripts` |
| `scripts/native-smoke/make-fixtures.sh` | `scripts` |
| `scripts/native-smoke/performance-budget.json` | `scripts` |
| `scripts/native-smoke/performance-budget.mjs` | `scripts` |
| `scripts/native-smoke/performance-budget.test.mjs` | `scripts` |
| `scripts/native-smoke/profile-fixture.test.mjs` | `scripts` |
| `scripts/native-smoke/run.sh` | `scripts` |
| `scripts/native-smoke/server.py` | `scripts` |
| `scripts/native-smoke/smoke.mjs` | `scripts` |
| `scripts/onboarding.sh` | `scripts` |
| `scripts/prepare-linux-speech.sh` | `scripts` |
| `scripts/quality-gate.sh` | `scripts` |
| `scripts/repo-guard.mjs` | `scripts` |
| `scripts/sync-version.cjs` | `scripts` |
| `scripts/tauri-command.mjs` | `scripts` |
| `scripts/third-party-notices.py` | `scripts` |
| `scripts/validate-version.cjs` | `scripts` |
| `scripts/verify-native-datasets.mjs` | `scripts` |
| `scripts/verify-native-gate-d9.mjs` | `scripts` |
| `scripts/verify-native-journey.mjs` | `scripts` |
| `scripts/verify-release-assets.cjs` | `scripts` |
| `scripts/verify-server-ecosystem.py` | `scripts` |
| `src-tauri/Cargo.lock` | `src-tauri` |
| `src-tauri/Cargo.toml` | `src-tauri` |
| `src-tauri/app-icon.svg` | `src-tauri` |
| `src-tauri/build.rs` | `src-tauri` |
| `src-tauri/capabilities/default.json` | `src-tauri` |
| `src-tauri/deny.toml` | `src-tauri` |
| `src-tauri/entitlements.plist` | `src-tauri` |
| `src-tauri/gen/android/.editorconfig` | `src-tauri` |
| `src-tauri/gen/android/.gitignore` | `src-tauri` |
| `src-tauri/gen/android/app/.gitignore` | `src-tauri` |
| `src-tauri/gen/android/app/build.gradle.kts` | `src-tauri` |
| `src-tauri/gen/android/app/proguard-rules.pro` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/AndroidManifest.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/java/io/github/millsydotdev/kinora/MainActivity.kt` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/drawable-xhdpi/tv_banner.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/drawable/ic_launcher_background.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/layout/activity_main.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-hdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-hdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-hdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-mdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-mdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-mdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xhdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xhdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xhdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xxhdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xxhdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/values-night/themes.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/values/colors.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/values/strings.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/values/themes.xml` | `src-tauri` |
| `src-tauri/gen/android/app/src/main/res/xml/file_paths.xml` | `src-tauri` |
| `src-tauri/gen/android/build.gradle.kts` | `src-tauri` |
| `src-tauri/gen/android/buildSrc/build.gradle.kts` | `src-tauri` |
| `src-tauri/gen/android/buildSrc/src/main/java/io/github/millsydotdev/kinora/kotlin/BuildTask.kt` | `src-tauri` |
| `src-tauri/gen/android/buildSrc/src/main/java/io/github/millsydotdev/kinora/kotlin/RustPlugin.kt` | `src-tauri` |
| `src-tauri/gen/android/gradle.properties` | `src-tauri` |
| `src-tauri/gen/android/gradle/wrapper/gradle-wrapper.jar` | `src-tauri` |
| `src-tauri/gen/android/gradle/wrapper/gradle-wrapper.properties` | `src-tauri` |
| `src-tauri/gen/android/gradlew` | `src-tauri` |
| `src-tauri/gen/android/gradlew.bat` | `src-tauri` |
| `src-tauri/gen/android/settings.gradle` | `src-tauri` |
| `src-tauri/icons/1024x1024.png` | `src-tauri` |
| `src-tauri/icons/128x128.png` | `src-tauri` |
| `src-tauri/icons/128x128@2x.png` | `src-tauri` |
| `src-tauri/icons/16x16.png` | `src-tauri` |
| `src-tauri/icons/24x24.png` | `src-tauri` |
| `src-tauri/icons/256x256.png` | `src-tauri` |
| `src-tauri/icons/32x32.png` | `src-tauri` |
| `src-tauri/icons/48x48.png` | `src-tauri` |
| `src-tauri/icons/512x512.png` | `src-tauri` |
| `src-tauri/icons/64x64.png` | `src-tauri` |
| `src-tauri/icons/Square107x107Logo.png` | `src-tauri` |
| `src-tauri/icons/Square142x142Logo.png` | `src-tauri` |
| `src-tauri/icons/Square150x150Logo.png` | `src-tauri` |
| `src-tauri/icons/Square284x284Logo.png` | `src-tauri` |
| `src-tauri/icons/Square30x30Logo.png` | `src-tauri` |
| `src-tauri/icons/Square310x310Logo.png` | `src-tauri` |
| `src-tauri/icons/Square44x44Logo.png` | `src-tauri` |
| `src-tauri/icons/Square71x71Logo.png` | `src-tauri` |
| `src-tauri/icons/Square89x89Logo.png` | `src-tauri` |
| `src-tauri/icons/StoreLogo.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-anydpi-v26/ic_launcher.xml` | `src-tauri` |
| `src-tauri/icons/android/mipmap-hdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-hdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-hdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-mdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-mdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-mdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xhdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xhdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xhdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xxhdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xxhdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xxhdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_foreground.png` | `src-tauri` |
| `src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_round.png` | `src-tauri` |
| `src-tauri/icons/android/values/ic_launcher_background.xml` | `src-tauri` |
| `src-tauri/icons/icon.icns` | `src-tauri` |
| `src-tauri/icons/icon.ico` | `src-tauri` |
| `src-tauri/icons/icon.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-20x20@1x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-20x20@2x-1.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-20x20@2x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-20x20@3x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-29x29@1x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-29x29@2x-1.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-29x29@2x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-29x29@3x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-40x40@1x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-40x40@2x-1.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-40x40@2x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-40x40@3x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-512@2x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-60x60@2x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-60x60@3x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-76x76@1x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-76x76@2x.png` | `src-tauri` |
| `src-tauri/icons/ios/AppIcon-83.5x83.5@2x.png` | `src-tauri` |
| `src-tauri/speech-helper/CMakeLists.txt` | `src-tauri` |
| `src-tauri/speech-helper/THIRD-PARTY-LICENSES.txt` | `src-tauri` |
| `src-tauri/speech-helper/main.cpp` | `src-tauri` |
| `src-tauri/src/artwork.rs` | `src-tauri` |
| `src-tauri/src/bin/kinora_server.rs` | `src-tauri` |
| `src-tauri/src/bin/verify_updater_signature.rs` | `src-tauri` |
| `src-tauri/src/dash.rs` | `src-tauri` |
| `src-tauri/src/dlna.rs` | `src-tauri` |
| `src-tauri/src/downloader.rs` | `src-tauri` |
| `src-tauri/src/dvr.rs` | `src-tauri` |
| `src-tauri/src/fetch.rs` | `src-tauri` |
| `src-tauri/src/google_cast.rs` | `src-tauri` |
| `src-tauri/src/guides.rs` | `src-tauri` |
| `src-tauri/src/headless.rs` | `src-tauri` |
| `src-tauri/src/hls.rs` | `src-tauri` |
| `src-tauri/src/ingest.rs` | `src-tauri` |
| `src-tauri/src/lan_proxy.rs` | `src-tauri` |
| `src-tauri/src/lib.rs` | `src-tauri` |
| `src-tauri/src/linux_speech.rs` | `src-tauri` |
| `src-tauri/src/local_audio.rs` | `src-tauri` |
| `src-tauri/src/local_media.rs` | `src-tauri` |
| `src-tauri/src/m3u.rs` | `src-tauri` |
| `src-tauri/src/main.rs` | `src-tauri` |
| `src-tauri/src/metadata_vault.rs` | `src-tauri` |
| `src-tauri/src/parking.rs` | `src-tauri` |
| `src-tauri/src/pin.rs` | `src-tauri` |
| `src-tauri/src/receiver_relay.rs` | `src-tauri` |
| `src-tauri/src/remote_mcp.rs` | `src-tauri` |
| `src-tauri/src/remote_server.rs` | `src-tauri` |
| `src-tauri/src/setup_fetch.rs` | `src-tauri` |
| `src-tauri/src/source_index.rs` | `src-tauri` |
| `src-tauri/src/source_index_store.rs` | `src-tauri` |
| `src-tauri/src/sources.rs` | `src-tauri` |
| `src-tauri/src/stalker.rs` | `src-tauri` |
| `src-tauri/src/stream.rs` | `src-tauri` |
| `src-tauri/src/updater.rs` | `src-tauri` |
| `src-tauri/src/xmltv.rs` | `src-tauri` |
| `src-tauri/src/xtream.rs` | `src-tauri` |
| `src-tauri/tauri.conf.json` | `src-tauri` |
| `src-tauri/tauri.linux-speech.conf.json` | `src-tauri` |
| `src-tauri/tauri.staging.conf.json` | `src-tauri` |
| `src-tauri/tests/fixtures/updater-test.bin` | `src-tauri` |
| `src-tauri/tests/fixtures/updater-test.bin.sig` | `src-tauri` |
| `src/App.tsx` | `src` |
| `src/components/AgeRatingBadge.css` | `src` |
| `src/components/AgeRatingBadge.test.tsx` | `src` |
| `src/components/AgeRatingBadge.tsx` | `src` |
| `src/components/AmbientScreensaver.css` | `src` |
| `src/components/AmbientScreensaver.test.tsx` | `src` |
| `src/components/AmbientScreensaver.tsx` | `src` |
| `src/components/Art.test.tsx` | `src` |
| `src/components/ArtworkDiagnosticsModal.css` | `src` |
| `src/components/ArtworkDiagnosticsModal.test.tsx` | `src` |
| `src/components/ArtworkDiagnosticsModal.tsx` | `src` |
| `src/components/ArtworkDiagnosticsModalEnrichment.test.tsx` | `src` |
| `src/components/ArtworkLightboxModal.css` | `src` |
| `src/components/ArtworkLightboxModal.tsx` | `src` |
| `src/components/AudioEqualizer.test.tsx` | `src` |
| `src/components/AudioNowPlayingModal.css` | `src` |
| `src/components/AudioNowPlayingModal.test.tsx` | `src` |
| `src/components/AudioNowPlayingModal.tsx` | `src` |
| `src/components/AudioPlayerBar.css` | `src` |
| `src/components/AudioPlayerBar.test.tsx` | `src` |
| `src/components/AudioPlayerBar.tsx` | `src` |
| `src/components/AudioVisualizer.css` | `src` |
| `src/components/AudioVisualizer.test.tsx` | `src` |
| `src/components/AudioVisualizer.tsx` | `src` |
| `src/components/AudiobookBookmarkPanel.css` | `src` |
| `src/components/AudiobookBookmarkPanel.tsx` | `src` |
| `src/components/BackgroundTaskCenter.css` | `src` |
| `src/components/BackgroundTaskCenter.test.tsx` | `src` |
| `src/components/BackgroundTaskCenter.tsx` | `src` |
| `src/components/BingeCountdownOverlay.css` | `src` |
| `src/components/BingeCountdownOverlay.test.tsx` | `src` |
| `src/components/BingeCountdownOverlay.tsx` | `src` |
| `src/components/BookReaderAppearancePersistence.test.tsx` | `src` |
| `src/components/BookReaderModal.css` | `src` |
| `src/components/BookReaderModal.test.tsx` | `src` |
| `src/components/BookReaderModal.tsx` | `src` |
| `src/components/BouquetManagerModal.css` | `src` |
| `src/components/BouquetManagerModal.test.tsx` | `src` |
| `src/components/BouquetManagerModal.tsx` | `src` |
| `src/components/Breadcrumbs.css` | `src` |
| `src/components/Breadcrumbs.tsx` | `src` |
| `src/components/BroadcastHub.css` | `src` |
| `src/components/BroadcastHub.test.tsx` | `src` |
| `src/components/BroadcastHub.tsx` | `src` |
| `src/components/CastModal.css` | `src` |
| `src/components/CastModal.test.tsx` | `src` |
| `src/components/CastModal.tsx` | `src` |
| `src/components/CatchupBrowserModal.css` | `src` |
| `src/components/CatchupBrowserModal.test.tsx` | `src` |
| `src/components/CatchupBrowserModal.tsx` | `src` |
| `src/components/CategoryDrawer.css` | `src` |
| `src/components/CategoryDrawer.test.tsx` | `src` |
| `src/components/CategoryDrawer.tsx` | `src` |
| `src/components/ChapterTicks.css` | `src` |
| `src/components/ChapterTicks.test.tsx` | `src` |
| `src/components/ChapterTicks.tsx` | `src` |
| `src/components/CollapsibleSection.css` | `src` |
| `src/components/CollapsibleSection.tsx` | `src` |
| `src/components/CollectionCoverMontage.css` | `src` |
| `src/components/CollectionCoverMontage.tsx` | `src` |
| `src/components/CollectionDialog.test.tsx` | `src` |
| `src/components/CollectionDialog.tsx` | `src` |
| `src/components/ContentRail.css` | `src` |
| `src/components/ContentRail.test.tsx` | `src` |
| `src/components/ContentRail.tsx` | `src` |
| `src/components/Dialog.tsx` | `src` |
| `src/components/DislikeModal.css` | `src` |
| `src/components/DislikeModal.tsx` | `src` |
| `src/components/DownloadsModal.css` | `src` |
| `src/components/DownloadsModal.test.tsx` | `src` |
| `src/components/DownloadsModal.tsx` | `src` |
| `src/components/EncryptedBackupModal.css` | `src` |
| `src/components/EncryptedBackupModal.test.tsx` | `src` |
| `src/components/EncryptedBackupModal.tsx` | `src` |
| `src/components/EpgMappingModal.css` | `src` |
| `src/components/EpgMappingModal.test.tsx` | `src` |
| `src/components/EpgMappingModal.tsx` | `src` |
| `src/components/EpgStatusModal.css` | `src` |
| `src/components/EpgStatusModal.test.tsx` | `src` |
| `src/components/EpgStatusModal.tsx` | `src` |
| `src/components/EpisodeCardArtwork.test.tsx` | `src` |
| `src/components/EpisodeDetailModal.css` | `src` |
| `src/components/EpisodeDetailModal.test.tsx` | `src` |
| `src/components/EpisodeDetailModal.tsx` | `src` |
| `src/components/ErrorBoundary.test.tsx` | `src` |
| `src/components/ErrorBoundary.tsx` | `src` |
| `src/components/FrontendExpansionFeatures.test.tsx` | `src` |
| `src/components/GenreArtworkSettings.css` | `src` |
| `src/components/GenreArtworkSettings.tsx` | `src` |
| `src/components/GenreCard.css` | `src` |
| `src/components/GenreCard.test.tsx` | `src` |
| `src/components/GenreCard.tsx` | `src` |
| `src/components/GlassActionButton.css` | `src` |
| `src/components/GlassActionButton.tsx` | `src` |
| `src/components/GuidedTourHost.css` | `src` |
| `src/components/GuidedTourHost.test.tsx` | `src` |
| `src/components/GuidedTourHost.tsx` | `src` |
| `src/components/HomeCustomizeModal.css` | `src` |
| `src/components/HomeCustomizeModal.test.tsx` | `src` |
| `src/components/HomeCustomizeModal.tsx` | `src` |
| `src/components/HomeSampleStatus.css` | `src` |
| `src/components/HomeSampleStatus.test.tsx` | `src` |
| `src/components/HomeSampleStatus.tsx` | `src` |
| `src/components/Icon.tsx` | `src` |
| `src/components/InactivityPromptOverlay.css` | `src` |
| `src/components/InactivityPromptOverlay.test.tsx` | `src` |
| `src/components/InactivityPromptOverlay.tsx` | `src` |
| `src/components/InputControllerSettings.css` | `src` |
| `src/components/InputControllerSettings.test.tsx` | `src` |
| `src/components/InputControllerSettings.tsx` | `src` |
| `src/components/KPlayMark.tsx` | `src` |
| `src/components/LiveMosaicGrid.css` | `src` |
| `src/components/LiveMosaicGrid.test.tsx` | `src` |
| `src/components/LiveMosaicGrid.tsx` | `src` |
| `src/components/LyricsViewer.css` | `src` |
| `src/components/LyricsViewer.test.tsx` | `src` |
| `src/components/LyricsViewer.tsx` | `src` |
| `src/components/MediaCategoryPage.css` | `src` |
| `src/components/MediaCategoryPage.test.tsx` | `src` |
| `src/components/MediaCategoryPage.tsx` | `src` |
| `src/components/MediaContextMenu.tsx` | `src` |
| `src/components/MediaServerModal.css` | `src` |
| `src/components/MediaServerModal.test.tsx` | `src` |
| `src/components/MediaServerModal.tsx` | `src` |
| `src/components/Notifications.css` | `src` |
| `src/components/Notifications.test.tsx` | `src` |
| `src/components/Notifications.tsx` | `src` |
| `src/components/NumericZapHUD.css` | `src` |
| `src/components/NumericZapHUD.test.tsx` | `src` |
| `src/components/NumericZapHUD.tsx` | `src` |
| `src/components/OfflineBanner.css` | `src` |
| `src/components/OfflineBanner.tsx` | `src` |
| `src/components/OpdsCatalogModal.css` | `src` |
| `src/components/OpdsCatalogModal.test.tsx` | `src` |
| `src/components/OpdsCatalogModal.tsx` | `src` |
| `src/components/OpticalNotificationLayer.tsx` | `src` |
| `src/components/OpticalSearchLayer.tsx` | `src` |
| `src/components/PageHeader.css` | `src` |
| `src/components/PageHeader.tsx` | `src` |
| `src/components/PageHeaderSearch.test.tsx` | `src` |
| `src/components/PdfCanvasViewer.test.tsx` | `src` |
| `src/components/PdfCanvasViewer.tsx` | `src` |
| `src/components/PersistentPlayerDock.css` | `src` |
| `src/components/PersistentPlayerDock.test.tsx` | `src` |
| `src/components/PersistentPlayerDock.tsx` | `src` |
| `src/components/PersonalPhotos.css` | `src` |
| `src/components/PersonalPhotos.test.tsx` | `src` |
| `src/components/PersonalPhotos.tsx` | `src` |
| `src/components/PlayerControlHub.css` | `src` |
| `src/components/PlayerControlHub.test.tsx` | `src` |
| `src/components/PlayerControlHub.tsx` | `src` |
| `src/components/PlayerNowNextBar.css` | `src` |
| `src/components/PlayerNowNextBar.test.tsx` | `src` |
| `src/components/PlayerNowNextBar.tsx` | `src` |
| `src/components/PlayerRecoveryStage.css` | `src` |
| `src/components/PlayerRecoveryStage.test.tsx` | `src` |
| `src/components/PlayerRecoveryStage.tsx` | `src` |
| `src/components/PodcastFeedModal.css` | `src` |
| `src/components/PodcastFeedModal.test.tsx` | `src` |
| `src/components/PodcastFeedModal.tsx` | `src` |
| `src/components/ProgrammeArt.test.tsx` | `src` |
| `src/components/QuickChannelDrawer.css` | `src` |
| `src/components/QuickChannelDrawer.test.tsx` | `src` |
| `src/components/QuickChannelDrawer.tsx` | `src` |
| `src/components/QuickSearchModal.css` | `src` |
| `src/components/QuickSearchModal.test.tsx` | `src` |
| `src/components/QuickSearchModal.tsx` | `src` |
| `src/components/RadioStationSchedule.tsx` | `src` |
| `src/components/RatingControls.css` | `src` |
| `src/components/RatingControls.test.tsx` | `src` |
| `src/components/RatingControls.tsx` | `src` |
| `src/components/RemoteControlModal.css` | `src` |
| `src/components/RemoteControlModal.test.tsx` | `src` |
| `src/components/RemoteControlModal.tsx` | `src` |
| `src/components/RemoteHintBar.css` | `src` |
| `src/components/RemoteHintBar.test.tsx` | `src` |
| `src/components/RemoteHintBar.tsx` | `src` |
| `src/components/ResourceCard.css` | `src` |
| `src/components/ResourceCard.test.tsx` | `src` |
| `src/components/ResourceCard.tsx` | `src` |
| `src/components/ResourceDetailModal.css` | `src` |
| `src/components/ResourceDetailModal.test.tsx` | `src` |
| `src/components/ResourceDetailModal.tsx` | `src` |
| `src/components/ResourceLicenceLabel.test.tsx` | `src` |
| `src/components/ResourceSportsDetails.test.tsx` | `src` |
| `src/components/SetupChecklist.css` | `src` |
| `src/components/SetupChecklist.tsx` | `src` |
| `src/components/ShareModal.css` | `src` |
| `src/components/ShareModal.test.tsx` | `src` |
| `src/components/ShareModal.tsx` | `src` |
| `src/components/Sidebar.css` | `src` |
| `src/components/Sidebar.test.tsx` | `src` |
| `src/components/Sidebar.tsx` | `src` |
| `src/components/SmartCollectionModal.css` | `src` |
| `src/components/SmartCollectionModal.test.tsx` | `src` |
| `src/components/SmartCollectionModal.tsx` | `src` |
| `src/components/SourceIndexDiscovery.tsx` | `src` |
| `src/components/StalkerServerModal.css` | `src` |
| `src/components/StalkerServerModal.test.tsx` | `src` |
| `src/components/StalkerServerModal.tsx` | `src` |
| `src/components/StoryboardFrame.test.tsx` | `src` |
| `src/components/StoryboardFrame.tsx` | `src` |
| `src/components/StreamCheckerModal.css` | `src` |
| `src/components/StreamCheckerModal.test.tsx` | `src` |
| `src/components/StreamCheckerModal.tsx` | `src` |
| `src/components/StreamTelemetry.css` | `src` |
| `src/components/StreamTelemetry.test.tsx` | `src` |
| `src/components/StreamTelemetry.tsx` | `src` |
| `src/components/StreamingComponents.tsx` | `src` |
| `src/components/SubtitleSearchModal.css` | `src` |
| `src/components/SubtitleSearchModal.test.tsx` | `src` |
| `src/components/SubtitleSearchModal.tsx` | `src` |
| `src/components/SyncPlayModal.css` | `src` |
| `src/components/SyncPlayModal.test.tsx` | `src` |
| `src/components/SyncPlayModal.tsx` | `src` |
| `src/components/TechnicalBadges.css` | `src` |
| `src/components/TechnicalBadges.tsx` | `src` |
| `src/components/Tiles.test.tsx` | `src` |
| `src/components/Tiles.tsx` | `src` |
| `src/components/TitleActions.tsx` | `src` |
| `src/components/Toast.tsx` | `src` |
| `src/components/TrailerPlayerModal.css` | `src` |
| `src/components/TrailerPlayerModal.tsx` | `src` |
| `src/components/TraktSettingsModal.css` | `src` |
| `src/components/TraktSettingsModal.test.tsx` | `src` |
| `src/components/TraktSettingsModal.tsx` | `src` |
| `src/components/UpdateNotificationBanner.css` | `src` |
| `src/components/UpdateNotificationBanner.tsx` | `src` |
| `src/components/VirtualKeyboard.css` | `src` |
| `src/components/VirtualKeyboard.test.tsx` | `src` |
| `src/components/VirtualKeyboard.tsx` | `src` |
| `src/components/VoiceSearchButton.css` | `src` |
| `src/components/VoiceSearchButton.test.tsx` | `src` |
| `src/components/VoiceSearchButton.tsx` | `src` |
| `src/components/WhatsNewModal.css` | `src` |
| `src/components/WhatsNewModal.tsx` | `src` |
| `src/components/XtreamServerModal.css` | `src` |
| `src/components/XtreamServerModal.test.tsx` | `src` |
| `src/components/XtreamServerModal.tsx` | `src` |
| `src/components/ZappingOverlay.css` | `src` |
| `src/components/ZappingOverlay.test.tsx` | `src` |
| `src/components/ZappingOverlay.tsx` | `src` |
| `src/components/design-system/Badge.tsx` | `src` |
| `src/components/design-system/Button.tsx` | `src` |
| `src/components/design-system/Card.tsx` | `src` |
| `src/components/design-system/Checkbox.tsx` | `src` |
| `src/components/design-system/CommandPalette.css` | `src` |
| `src/components/design-system/CommandPalette.test.tsx` | `src` |
| `src/components/design-system/CommandPalette.tsx` | `src` |
| `src/components/design-system/ContextMenu.css` | `src` |
| `src/components/design-system/ContextMenu.test.tsx` | `src` |
| `src/components/design-system/ContextMenu.tsx` | `src` |
| `src/components/design-system/DropdownSelect.test.tsx` | `src` |
| `src/components/design-system/DropdownSelect.tsx` | `src` |
| `src/components/design-system/Feedback.test.tsx` | `src` |
| `src/components/design-system/Feedback.tsx` | `src` |
| `src/components/design-system/Input.tsx` | `src` |
| `src/components/design-system/Modal.tsx` | `src` |
| `src/components/design-system/Primitives.tsx` | `src` |
| `src/components/design-system/Select.tsx` | `src` |
| `src/components/design-system/ShortcutsModal.css` | `src` |
| `src/components/design-system/ShortcutsModal.tsx` | `src` |
| `src/components/design-system/Tabs.tsx` | `src` |
| `src/components/design-system/Tooltip.tsx` | `src` |
| `src/components/design-system/design-system.css` | `src` |
| `src/components/design-system/design-system.test.tsx` | `src` |
| `src/components/design-system/index.ts` | `src` |
| `src/components/ui.tsx` | `src` |
| `src/data/artworkEngine.test.ts` | `src` |
| `src/data/artworkEngine.ts` | `src` |
| `src/data/catalog.ts` | `src` |
| `src/data/changelog.json` | `src` |
| `src/data/channelCategories.test.ts` | `src` |
| `src/data/channelCategories.ts` | `src` |
| `src/data/channels.ts` | `src` |
| `src/data/days.test.ts` | `src` |
| `src/data/discoveredResources.test.ts` | `src` |
| `src/data/discoveredResources.ts` | `src` |
| `src/data/genre-art.test.ts` | `src` |
| `src/data/genre-art.ts` | `src` |
| `src/data/genreArtwork.ts` | `src` |
| `src/data/genreTaxonomy.ts` | `src` |
| `src/data/lifecycle.test.ts` | `src` |
| `src/data/lifecycle.ts` | `src` |
| `src/data/mediaAssetModel.ts` | `src` |
| `src/data/mediaTaxonomy.ts` | `src` |
| `src/data/metadataProviders.test.ts` | `src` |
| `src/data/metadataProviders.ts` | `src` |
| `src/data/openCatalogue.ts` | `src` |
| `src/data/personalLibrary.ts` | `src` |
| `src/data/provenance.ts` | `src` |
| `src/data/refs.test.ts` | `src` |
| `src/data/refs.ts` | `src` |
| `src/data/sourceCompatibility.ts` | `src` |
| `src/data/sources.ts` | `src` |
| `src/data/types.ts` | `src` |
| `src/hls-light.d.ts` | `src` |
| `src/lib/analytics.test.ts` | `src` |
| `src/lib/analytics.ts` | `src` |
| `src/lib/appearanceLooks.test.ts` | `src` |
| `src/lib/appearanceLooks.ts` | `src` |
| `src/lib/artworkGenreRegression.test.tsx` | `src` |
| `src/lib/artworkIntegration.test.tsx` | `src` |
| `src/lib/artworkResolver.ts` | `src` |
| `src/lib/artworkSuitability.ts` | `src` |
| `src/lib/audioCatalogue.test.ts` | `src` |
| `src/lib/audioCatalogue.ts` | `src` |
| `src/lib/audioEnhancer.test.ts` | `src` |
| `src/lib/audioEnhancer.ts` | `src` |
| `src/lib/audioNowPlaying.ts` | `src` |
| `src/lib/audioQueueOrder.test.ts` | `src` |
| `src/lib/audioQueueOrder.ts` | `src` |
| `src/lib/audioTrackArtwork.ts` | `src` |
| `src/lib/audiobookBookmarks.test.ts` | `src` |
| `src/lib/audiobookBookmarks.ts` | `src` |
| `src/lib/audiobookFeed.test.ts` | `src` |
| `src/lib/audiobookFeed.ts` | `src` |
| `src/lib/audiobookOffline.test.ts` | `src` |
| `src/lib/audiobookOffline.ts` | `src` |
| `src/lib/backupLibraryRestore.test.ts` | `src` |
| `src/lib/backupLibraryRestore.ts` | `src` |
| `src/lib/bingeMode.test.ts` | `src` |
| `src/lib/bingeMode.ts` | `src` |
| `src/lib/bookLimits.ts` | `src` |
| `src/lib/bookParser.test.ts` | `src` |
| `src/lib/bookParser.ts` | `src` |
| `src/lib/bouquetManager.test.ts` | `src` |
| `src/lib/bouquetManager.ts` | `src` |
| `src/lib/browsableXtreamCatalogue.ts` | `src` |
| `src/lib/bundledEditorialStill.test.ts` | `src` |
| `src/lib/bundledEditorialStill.ts` | `src` |
| `src/lib/capabilities.test.ts` | `src` |
| `src/lib/capabilities.ts` | `src` |
| `src/lib/casting/manager.ts` | `src` |
| `src/lib/casting/types.ts` | `src` |
| `src/lib/changelog.test.ts` | `src` |
| `src/lib/changelog.ts` | `src` |
| `src/lib/channelRecall.test.ts` | `src` |
| `src/lib/channelRecall.ts` | `src` |
| `src/lib/channelSorting.test.ts` | `src` |
| `src/lib/channelSorting.ts` | `src` |
| `src/lib/chapters.test.ts` | `src` |
| `src/lib/chapters.ts` | `src` |
| `src/lib/cleanTitle.test.ts` | `src` |
| `src/lib/cleanTitle.ts` | `src` |
| `src/lib/clientSync.test.ts` | `src` |
| `src/lib/clientSync.ts` | `src` |
| `src/lib/clipboard.test.ts` | `src` |
| `src/lib/clipboard.ts` | `src` |
| `src/lib/collectionExport.test.ts` | `src` |
| `src/lib/collectionExport.ts` | `src` |
| `src/lib/comicRaster.ts` | `src` |
| `src/lib/commands.test.ts` | `src` |
| `src/lib/commands.ts` | `src` |
| `src/lib/crypto.ts` | `src` |
| `src/lib/dashAudio.test.ts` | `src` |
| `src/lib/dashAudio.ts` | `src` |
| `src/lib/dlna.test.ts` | `src` |
| `src/lib/downloadPlayback.test.ts` | `src` |
| `src/lib/downloadPlayback.ts` | `src` |
| `src/lib/downloader.test.ts` | `src` |
| `src/lib/downloader.ts` | `src` |
| `src/lib/edlParser.test.ts` | `src` |
| `src/lib/edlParser.ts` | `src` |
| `src/lib/educationLessons.test.ts` | `src` |
| `src/lib/educationLessons.ts` | `src` |
| `src/lib/encryptedBackup.test.ts` | `src` |
| `src/lib/encryptedBackup.ts` | `src` |
| `src/lib/epgFuzzy.test.ts` | `src` |
| `src/lib/epgFuzzy.ts` | `src` |
| `src/lib/featureFlags.test.ts` | `src` |
| `src/lib/featureFlags.ts` | `src` |
| `src/lib/featuredSelection.test.ts` | `src` |
| `src/lib/featuredSelection.ts` | `src` |
| `src/lib/gamepadNav.test.ts` | `src` |
| `src/lib/gamepadNav.ts` | `src` |
| `src/lib/genreBrowseFormat.ts` | `src` |
| `src/lib/genreClassifier.ts` | `src` |
| `src/lib/genreTaxonomy.test.ts` | `src` |
| `src/lib/geometry.test.ts` | `src` |
| `src/lib/geometry.ts` | `src` |
| `src/lib/gestures.test.ts` | `src` |
| `src/lib/gestures.ts` | `src` |
| `src/lib/globalSearchMatrix.test.ts` | `src` |
| `src/lib/globalSearchMatrix.ts` | `src` |
| `src/lib/homeFeed.test.ts` | `src` |
| `src/lib/homeFeed.ts` | `src` |
| `src/lib/htmlText.test.ts` | `src` |
| `src/lib/htmlText.ts` | `src` |
| `src/lib/inactivityGuard.test.ts` | `src` |
| `src/lib/inactivityGuard.ts` | `src` |
| `src/lib/inputManager.test.ts` | `src` |
| `src/lib/inputManager.ts` | `src` |
| `src/lib/kidsMode.test.ts` | `src` |
| `src/lib/kidsMode.ts` | `src` |
| `src/lib/languageNames.test.ts` | `src` |
| `src/lib/languageNames.ts` | `src` |
| `src/lib/library.ts` | `src` |
| `src/lib/liveRetainedTimeline.test.ts` | `src` |
| `src/lib/liveRetainedTimeline.ts` | `src` |
| `src/lib/localMusicBrowse.test.ts` | `src` |
| `src/lib/localMusicBrowse.ts` | `src` |
| `src/lib/localMusicFavourites.ts` | `src` |
| `src/lib/localMusicPlaylists.test.ts` | `src` |
| `src/lib/localMusicPlaylists.ts` | `src` |
| `src/lib/lyrics.test.ts` | `src` |
| `src/lib/lyrics.ts` | `src` |
| `src/lib/material.test.ts` | `src` |
| `src/lib/material.ts` | `src` |
| `src/lib/mediaInteroperability.test.ts` | `src` |
| `src/lib/mediaServer/emby.ts` | `src` |
| `src/lib/mediaServer/index.ts` | `src` |
| `src/lib/mediaServer/jellyfin.ts` | `src` |
| `src/lib/mediaServer/manager.ts` | `src` |
| `src/lib/mediaServer/mediaServer.test.ts` | `src` |
| `src/lib/mediaServer/plex.ts` | `src` |
| `src/lib/mediaServer/transport.ts` | `src` |
| `src/lib/mediaServer/types.ts` | `src` |
| `src/lib/mediaSession.test.ts` | `src` |
| `src/lib/mediaSession.ts` | `src` |
| `src/lib/mediaUrl.test.ts` | `src` |
| `src/lib/mediaUrl.ts` | `src` |
| `src/lib/migrate.test.ts` | `src` |
| `src/lib/migrate.ts` | `src` |
| `src/lib/motion.test.ts` | `src` |
| `src/lib/motion.ts` | `src` |
| `src/lib/native.test.ts` | `src` |
| `src/lib/native.ts` | `src` |
| `src/lib/newsFeeds.test.ts` | `src` |
| `src/lib/newsFeeds.ts` | `src` |
| `src/lib/onboarding.test.ts` | `src` |
| `src/lib/onboarding.ts` | `src` |
| `src/lib/onboardingLearning.test.ts` | `src` |
| `src/lib/onboardingLearning.ts` | `src` |
| `src/lib/onboardingWorkflow.test.ts` | `src` |
| `src/lib/onboardingWorkflow.ts` | `src` |
| `src/lib/opds/client.test.ts` | `src` |
| `src/lib/opds/client.ts` | `src` |
| `src/lib/opds/index.ts` | `src` |
| `src/lib/opds/opds.test.ts` | `src` |
| `src/lib/opds/parser.ts` | `src` |
| `src/lib/opds/textEdition.test.ts` | `src` |
| `src/lib/opds/textEdition.ts` | `src` |
| `src/lib/opds/types.ts` | `src` |
| `src/lib/openSubtitles.test.ts` | `src` |
| `src/lib/openSubtitles.ts` | `src` |
| `src/lib/opml.test.ts` | `src` |
| `src/lib/opml.ts` | `src` |
| `src/lib/overhaulPerf.test.ts` | `src` |
| `src/lib/overlayFocus.ts` | `src` |
| `src/lib/playback.ts` | `src` |
| `src/lib/playerOverlayController.test.ts` | `src` |
| `src/lib/playerOverlayController.ts` | `src` |
| `src/lib/podcast/client.test.ts` | `src` |
| `src/lib/podcast/client.ts` | `src` |
| `src/lib/podcast/index.ts` | `src` |
| `src/lib/podcast/parser.ts` | `src` |
| `src/lib/podcast/podcast.test.ts` | `src` |
| `src/lib/podcast/storage.ts` | `src` |
| `src/lib/podcast/types.ts` | `src` |
| `src/lib/portableBackupTransaction.test.ts` | `src` |
| `src/lib/portableBackupTransaction.ts` | `src` |
| `src/lib/publisherFeeds.test.tsx` | `src` |
| `src/lib/publisherFeeds.ts` | `src` |
| `src/lib/qrCode.test.ts` | `src` |
| `src/lib/qrCode.ts` | `src` |
| `src/lib/qualityBadges.test.ts` | `src` |
| `src/lib/qualityBadges.ts` | `src` |
| `src/lib/radioSchedule.test.tsx` | `src` |
| `src/lib/radioSchedule.ts` | `src` |
| `src/lib/radioStationLinks.ts` | `src` |
| `src/lib/readerPreferences.test.ts` | `src` |
| `src/lib/readerPreferences.ts` | `src` |
| `src/lib/recommendations.test.ts` | `src` |
| `src/lib/recommendations.ts` | `src` |
| `src/lib/reconnectController.test.ts` | `src` |
| `src/lib/reconnectController.ts` | `src` |
| `src/lib/release-pipeline.test.ts` | `src` |
| `src/lib/remoteNav.test.ts` | `src` |
| `src/lib/remoteNav.ts` | `src` |
| `src/lib/remoteServerSync.test.ts` | `src` |
| `src/lib/remoteServerSync.ts` | `src` |
| `src/lib/screenshot.test.ts` | `src` |
| `src/lib/screenshot.ts` | `src` |
| `src/lib/skipEngine.test.ts` | `src` |
| `src/lib/skipEngine.ts` | `src` |
| `src/lib/smartCollections.test.ts` | `src` |
| `src/lib/smartCollections.ts` | `src` |
| `src/lib/soundEffects.test.ts` | `src` |
| `src/lib/soundEffects.ts` | `src` |
| `src/lib/sourceCompatibility.test.ts` | `src` |
| `src/lib/sourceIndex.test.ts` | `src` |
| `src/lib/sourceIndex.ts` | `src` |
| `src/lib/stalker.test.ts` | `src` |
| `src/lib/stalker.ts` | `src` |
| `src/lib/streamChecker.test.ts` | `src` |
| `src/lib/streamChecker.ts` | `src` |
| `src/lib/streamTesting.ts` | `src` |
| `src/lib/subtitles.test.ts` | `src` |
| `src/lib/subtitles.ts` | `src` |
| `src/lib/syncPlay.test.ts` | `src` |
| `src/lib/syncPlay.ts` | `src` |
| `src/lib/theme.test.ts` | `src` |
| `src/lib/theme.ts` | `src` |
| `src/lib/time.test.ts` | `src` |
| `src/lib/time.ts` | `src` |
| `src/lib/trakt.test.ts` | `src` |
| `src/lib/trakt.ts` | `src` |
| `src/lib/trickplay.test.ts` | `src` |
| `src/lib/trickplay.ts` | `src` |
| `src/lib/typography.test.ts` | `src` |
| `src/lib/typography.ts` | `src` |
| `src/lib/updater-upgrade.test.ts` | `src` |
| `src/lib/updaterState.ts` | `src` |
| `src/lib/useArtwork.test.tsx` | `src` |
| `src/lib/useArtwork.ts` | `src` |
| `src/lib/useFocusTrap.test.tsx` | `src` |
| `src/lib/useFocusTrap.ts` | `src` |
| `src/lib/useGenreCatalogue.test.tsx` | `src` |
| `src/lib/useGenreCatalogue.ts` | `src` |
| `src/lib/useReorderFocus.ts` | `src` |
| `src/lib/versioning.test.ts` | `src` |
| `src/lib/videoGeometry.test.ts` | `src` |
| `src/lib/videoGeometry.ts` | `src` |
| `src/lib/vodAggregation.test.ts` | `src` |
| `src/lib/vodAggregation.ts` | `src` |
| `src/lib/voiceAndAgent.test.ts` | `src` |
| `src/lib/voiceAndAgent.ts` | `src` |
| `src/lib/voiceCommand.test.ts` | `src` |
| `src/lib/voiceCommand.ts` | `src` |
| `src/lib/wave4Features.test.ts` | `src` |
| `src/lib/workflowSecurity.test.ts` | `src` |
| `src/lib/xtreamCatchup.test.ts` | `src` |
| `src/lib/xtreamCatchup.ts` | `src` |
| `src/lib/xtreamFallback.test.ts` | `src` |
| `src/lib/xtreamFallback.ts` | `src` |
| `src/logic.test.ts` | `src` |
| `src/main.tsx` | `src` |
| `src/screens/AddPersonalSource.test.tsx` | `src` |
| `src/screens/ArchivesScreen.tsx` | `src` |
| `src/screens/ArtworkAndShare.test.tsx` | `src` |
| `src/screens/ArtworkLibraryScreen.css` | `src` |
| `src/screens/ArtworkLibraryScreen.test.tsx` | `src` |
| `src/screens/ArtworkLibraryScreen.tsx` | `src` |
| `src/screens/AudiobookFeedShelf.css` | `src` |
| `src/screens/AudiobookFeedShelf.tsx` | `src` |
| `src/screens/AudiobooksScreen.tsx` | `src` |
| `src/screens/BooksOpdsFlow.test.tsx` | `src` |
| `src/screens/BooksScreen.test.tsx` | `src` |
| `src/screens/BooksScreen.tsx` | `src` |
| `src/screens/Bookshelf.css` | `src` |
| `src/screens/Browse.css` | `src` |
| `src/screens/CodecSupport.test.tsx` | `src` |
| `src/screens/CollectionMontage.test.tsx` | `src` |
| `src/screens/CultureScreen.tsx` | `src` |
| `src/screens/D91Regression.test.tsx` | `src` |
| `src/screens/DeadStreamTracking.test.tsx` | `src` |
| `src/screens/Detail.css` | `src` |
| `src/screens/DiscoverScreen.tsx` | `src` |
| `src/screens/DiscoveryFlows.test.tsx` | `src` |
| `src/screens/DisplayOptionsSwitch.test.tsx` | `src` |
| `src/screens/DocumentariesScreen.css` | `src` |
| `src/screens/DocumentariesScreen.tsx` | `src` |
| `src/screens/DvrCatchup.test.tsx` | `src` |
| `src/screens/EducationScreen.css` | `src` |
| `src/screens/EducationScreen.tsx` | `src` |
| `src/screens/GamingScreen.tsx` | `src` |
| `src/screens/GateD9Virtualization.test.tsx` | `src` |
| `src/screens/GenreBrowseScreen.tsx` | `src` |
| `src/screens/GenreDiscovery.test.tsx` | `src` |
| `src/screens/GenreScreens.test.tsx` | `src` |
| `src/screens/GuideFlows.test.tsx` | `src` |
| `src/screens/HelpCentre.css` | `src` |
| `src/screens/HelpCentre.test.tsx` | `src` |
| `src/screens/HelpCentre.tsx` | `src` |
| `src/screens/Home.css` | `src` |
| `src/screens/Home.tsx` | `src` |
| `src/screens/HomeAcceptanceFunctional.test.tsx` | `src` |
| `src/screens/HomeColdLoad.test.tsx` | `src` |
| `src/screens/HomeRedesignLayout.test.tsx` | `src` |
| `src/screens/HomeTvLauncher.test.tsx` | `src` |
| `src/screens/HomeXtreamVisibility.test.tsx` | `src` |
| `src/screens/InternationalDiscovery.test.tsx` | `src` |
| `src/screens/LanguageScreen.tsx` | `src` |
| `src/screens/Library.css` | `src` |
| `src/screens/Library.tsx` | `src` |
| `src/screens/LibraryXtreamProgress.test.tsx` | `src` |
| `src/screens/LiveScale.test.tsx` | `src` |
| `src/screens/LiveScaleBenchmark.test.tsx` | `src` |
| `src/screens/LiveTV.css` | `src` |
| `src/screens/LiveTV.tsx` | `src` |
| `src/screens/LiveTvServerSwitching.test.tsx` | `src` |
| `src/screens/LocalMediaOnboarding.test.tsx` | `src` |
| `src/screens/LocalMediaTab.css` | `src` |
| `src/screens/LocalMediaTab.tsx` | `src` |
| `src/screens/LocalMusic.css` | `src` |
| `src/screens/LocalMusicPlaylists.tsx` | `src` |
| `src/screens/MaterialLab.css` | `src` |
| `src/screens/MaterialLab.test.tsx` | `src` |
| `src/screens/MaterialLab.tsx` | `src` |
| `src/screens/MediaCategoryScreens.test.tsx` | `src` |
| `src/screens/MediaStreaming.css` | `src` |
| `src/screens/MovieDetail.tsx` | `src` |
| `src/screens/Movies.tsx` | `src` |
| `src/screens/MoviesProviderVisibility.test.tsx` | `src` |
| `src/screens/MusicScreen.tsx` | `src` |
| `src/screens/NatureScienceScreen.tsx` | `src` |
| `src/screens/NewsFeedPanel.css` | `src` |
| `src/screens/NewsFeedPanel.tsx` | `src` |
| `src/screens/NewsScreen.tsx` | `src` |
| `src/screens/PairedMoviePlayback.test.tsx` | `src` |
| `src/screens/Persistence.test.tsx` | `src` |
| `src/screens/Player.css` | `src` |
| `src/screens/Player.tsx` | `src` |
| `src/screens/PlayerOverlayAndShortcuts.test.tsx` | `src` |
| `src/screens/PlayerPlayback.test.tsx` | `src` |
| `src/screens/PlayerSleepHud.test.tsx` | `src` |
| `src/screens/PlaylistScreens.test.tsx` | `src` |
| `src/screens/PodcastSources.tsx` | `src` |
| `src/screens/PodcastsScreen.tsx` | `src` |
| `src/screens/PublishProviderCatalogue.test.tsx` | `src` |
| `src/screens/RadioScreen.css` | `src` |
| `src/screens/RadioScreen.tsx` | `src` |
| `src/screens/RealOnly.test.tsx` | `src` |
| `src/screens/Recordings.css` | `src` |
| `src/screens/Recordings.tsx` | `src` |
| `src/screens/RecordingsActions.test.tsx` | `src` |
| `src/screens/RemindersNotify.test.tsx` | `src` |
| `src/screens/SavedSourcePlayback.test.tsx` | `src` |
| `src/screens/ScheduledRefresh.test.tsx` | `src` |
| `src/screens/Search.css` | `src` |
| `src/screens/Search.tsx` | `src` |
| `src/screens/SearchAudiobooks.test.tsx` | `src` |
| `src/screens/SearchBookshelf.test.tsx` | `src` |
| `src/screens/SearchLocalEpisodes.test.tsx` | `src` |
| `src/screens/SearchMusicQueue.test.tsx` | `src` |
| `src/screens/SearchPersistence.test.tsx` | `src` |
| `src/screens/SearchPodcastEpisodes.test.tsx` | `src` |
| `src/screens/SearchSuggestions.test.tsx` | `src` |
| `src/screens/SearchXtreamVisibility.test.tsx` | `src` |
| `src/screens/SeriesBrowse.tsx` | `src` |
| `src/screens/SeriesDetail.tsx` | `src` |
| `src/screens/SeriesDetailLoading.test.tsx` | `src` |
| `src/screens/Settings.css` | `src` |
| `src/screens/Settings.tsx` | `src` |
| `src/screens/SettingsHonesty.test.tsx` | `src` |
| `src/screens/SettingsReset.test.tsx` | `src` |
| `src/screens/Setup.css` | `src` |
| `src/screens/Setup.test.tsx` | `src` |
| `src/screens/Setup.tsx` | `src` |
| `src/screens/SmartTvCorrectionsRegression.test.tsx` | `src` |
| `src/screens/SourceFlows.test.tsx` | `src` |
| `src/screens/Sources.css` | `src` |
| `src/screens/Sources.test.tsx` | `src` |
| `src/screens/Sources.tsx` | `src` |
| `src/screens/SourcesDeepLink.test.tsx` | `src` |
| `src/screens/SourcesMasterDiscovery.tsx` | `src` |
| `src/screens/SourcesPersonalTab.test.tsx` | `src` |
| `src/screens/SourcesPersonalTab.tsx` | `src` |
| `src/screens/SourcesTechnicalTab.tsx` | `src` |
| `src/screens/SportsScreen.tsx` | `src` |
| `src/screens/Stage4Verification.test.tsx` | `src` |
| `src/screens/StreamingCorrectionRegression.test.tsx` | `src` |
| `src/screens/ViewingHabitsTab.css` | `src` |
| `src/screens/ViewingHabitsTab.test.tsx` | `src` |
| `src/screens/ViewingHabitsTab.tsx` | `src` |
| `src/screens/VisualRegressionRecovery.test.tsx` | `src` |
| `src/screens/WhatsOn.css` | `src` |
| `src/screens/WhatsOn.tsx` | `src` |
| `src/screens/XtreamIntegration.test.tsx` | `src` |
| `src/screens/XtreamMoviesSeries.test.tsx` | `src` |
| `src/screens/material-lab-assets/amber-room.jpg` | `src` |
| `src/screens/material-lab-assets/blue-hour-room.jpg` | `src` |
| `src/screens/material-lab-assets/harbour-lights.jpg` | `src` |
| `src/screens/settings/SettingsCastingSection.tsx` | `src` |
| `src/screens/settings/SettingsPrimitives.tsx` | `src` |
| `src/screens/settings/SettingsSystemSections.tsx` | `src` |
| `src/screens/settings/SettingsThemeChoices.test.tsx` | `src` |
| `src/screens/settings/SettingsThemeChoices.tsx` | `src` |
| `src/screens/useAudiobookOfflineDownloads.ts` | `src` |
| `src/state/bookshelf.test.ts` | `src` |
| `src/state/bookshelf.ts` | `src` |
| `src/state/channel-matching.test.ts` | `src` |
| `src/state/channel-matching.ts` | `src` |
| `src/state/customArtwork.ts` | `src` |
| `src/state/genreCustomizations.ts` | `src` |
| `src/state/guideRequests.test.ts` | `src` |
| `src/state/guideRequests.ts` | `src` |
| `src/state/guideScope.test.ts` | `src` |
| `src/state/guideScope.ts` | `src` |
| `src/state/guides.test.ts` | `src` |
| `src/state/guides.ts` | `src` |
| `src/state/localMedia.test.tsx` | `src` |
| `src/state/localMedia.tsx` | `src` |
| `src/state/localMusicFavourites.test.tsx` | `src` |
| `src/state/mediaLibrary.test.tsx` | `src` |
| `src/state/mediaLibrary.ts` | `src` |
| `src/state/mediaServers.ts` | `src` |
| `src/state/opdsCatalogs.ts` | `src` |
| `src/state/playbackContext.test.tsx` | `src` |
| `src/state/playbackContext.tsx` | `src` |
| `src/state/playlists.test.ts` | `src` |
| `src/state/playlists.ts` | `src` |
| `src/state/podcastSubscriptions.native.test.ts` | `src` |
| `src/state/podcastSubscriptions.ts` | `src` |
| `src/state/profileStoreIsolation.test.tsx` | `src` |
| `src/state/profiles.test.tsx` | `src` |
| `src/state/profiles.tsx` | `src` |
| `src/state/scheduledSources.test.ts` | `src` |
| `src/state/scheduledSources.ts` | `src` |
| `src/state/store.test.ts` | `src` |
| `src/state/store.tsx` | `src` |
| `src/state/storePrivacy.test.tsx` | `src` |
| `src/state/uiState.test.tsx` | `src` |
| `src/state/uiState.tsx` | `src` |
| `src/state/updater.test.tsx` | `src` |
| `src/state/updater.tsx` | `src` |
| `src/state/useSavedVideo.test.tsx` | `src` |
| `src/state/useSavedVideo.ts` | `src` |
| `src/state/userPreferences.ts` | `src` |
| `src/styles/global.css` | `src` |
| `src/styles/presentation.css` | `src` |
| `src/vendor/liquid-glass/LICENSE` | `src` |
| `src/vendor/liquid-glass/UPSTREAM.md` | `src` |
| `src/vendor/liquid-glass/controls/glass/draw.js` | `src` |
| `src/vendor/liquid-glass/controls/glass/physics.js` | `src` |
| `src/vendor/liquid-glass/controls/glass/refractionMap.js` | `src` |
| `src/vendor/liquid-glass/controls/glass/runtime.js` | `src` |
| `src/vendor/liquid-glass/controls/glass/tokens.js` | `src` |
| `src/vendor/liquid-glass/controls/glass/useGlassCanvas.js` | `src` |
| `src/vendor/liquid-glass/controls/native-glass-switch.d.ts` | `src` |
| `src/vendor/liquid-glass/controls/native-glass-switch.js` | `src` |
| `src/vendor/liquid-glass/dom-snapshot.js` | `src` |
| `src/vendor/liquid-glass/engine.js` | `src` |
| `src/vendor/liquid-glass/glass-badge.d.ts` | `src` |
| `src/vendor/liquid-glass/glass-badge.js` | `src` |
| `src/vendor/liquid-glass/glass-button.d.ts` | `src` |
| `src/vendor/liquid-glass/glass-button.js` | `src` |
| `src/vendor/liquid-glass/glass-card.d.ts` | `src` |
| `src/vendor/liquid-glass/glass-card.js` | `src` |
| `src/vendor/liquid-glass/glass-layer.css` | `src` |
| `src/vendor/liquid-glass/glass-layer.d.ts` | `src` |
| `src/vendor/liquid-glass/glass-layer.js` | `src` |
| `src/vite-env.d.ts` | `src` |
| `tsconfig.json` | `root/build` |
| `vite.config.ts` | `root/build` |
