# Integration Capability Matrix

Status checked against the `v0.6.2` source on 2026-12-05. This is a source and automated-test audit, not a claim that third-party services or devices were reachable. Mocked, parser, and local-fixture tests establish only the behavior exercised by those tests.

## Status meanings

- **Verified locally**: a repository test exercises the stated path with a mock, parser fixture, or local server.
- **Implemented, live verification pending**: production code exists, but no authorized real account, source, service, or device was tested here.
- **Partial**: some flow is present, but a meaningful platform or end-to-end limit remains.
- **Unsupported**: the product explicitly rejects or does not implement the capability.
- **Unresolved**: the reported name does not identify a code path well enough to verify.

## User-facing integrations

| Integration | Status | What the code does | Evidence and limits |
|---|---|---|---|
| M3U / M3U8 playlists | Verified locally | Rust parses user-provided playlists, validates stream addresses, stores playlist metadata, and refreshes saved sources. HLS, DASH, and direct HTTP(S) playback use the guarded stream service. | `src-tauri/src/m3u.rs`, `src-tauri/src/fetch.rs`, `src-tauri/src/stream.rs`; Rust tests use parser and local-server fixtures. No real playlist or stream was tested in this pass. |
| Xtream | Implemented, live verification pending | Native code connects, loads live/VOD/series catalogues, EPG and catch-up links, and keeps credentials in the native vault. | `src-tauri/src/xtream.rs`; parser, vault, cache, and URL tests pass. No provider account was used. |
| Stalker / Ministra | Implemented, live verification pending | Native code probes portal variants, handshakes, loads catalogues/EPG, creates playback and catch-up links, and can reauthenticate an active session. | `src-tauri/src/stalker.rs`; parsing, capability, URL, and error-path tests exist. No portal was contacted. |
| XMLTV EPG | Verified locally | Rust parses bounded XMLTV, matches channel IDs, stores guide cache, queries programme windows, and preserves the last good guide after refresh failure. | `src-tauri/src/xmltv.rs`, `src-tauri/src/guides.rs`; parser, matching, cache, and local-fetch tests pass. No external guide was refreshed. |
| Catch-up | Partial | M3U, Xtream, and Stalker expose provider-specific catch-up metadata or URL construction and the Live TV UI exposes it when the source advertises support. | `src-tauri/src/xtream.rs`, `src-tauri/src/stalker.rs`, `src/screens/LiveTV.tsx`; link-generation tests pass. Actual provider catch-up playback was not verified. |
| DVR / series recording | Partial | Native storage, scheduling, capture, playback serving, cleanup and series rules are implemented. | `src-tauri/src/dvr.rs`; lifecycle and failure tests pass. No real broadcast stream was recorded in this pass. |
| User-supplied source index | Verified locally | Parses user-supplied repository, table, manifest, or playlist/guide indexes; extracted addresses use the ordinary playlist or guide import path. | `src-tauri/src/source_index.rs`; parser and guarded local-fixture tests pass. No index is contacted at startup. |
| TMDB | Implemented, live verification pending | Search, details, artwork, IDs and provider health use a user credential through the native credential vault. | `src/data/metadataProviders.ts`, `src/data/metadataProviders.test.ts`; credential errors and mocked response parsing are covered. No real key or provider request was used. |
| TVmaze | Verified locally | Search, lookup, series and episode metadata use the public API adapter and configured rate limit. | `src/data/metadataProviders.ts`, `src/data/metadataProviders.test.ts`; mocked response parsing is covered. No live request was made. |
| TheTVDB v4 | Implemented, live verification pending | Adapter supports API-key/PIN authentication, search and provider records. | `src/data/metadataProviders.ts`, `src-tauri/src/fetch.rs`; guarded host policy exists. No live credentials or provider-specific connection test were exercised in this pass. |
| Metadata credential storage | Verified locally | Native encrypted vault stores provider secrets; the UI now reports secure, session-only, and failed persistence distinctly. | `src-tauri/src/metadata_vault.rs`, `src/data/metadataProviders.ts`, `src/data/metadataProviders.test.ts`; encryption, tamper, failure, and concurrency tests pass. Restart behavior was not tested in a running desktop app here. |
| Plex / Jellyfin / Emby | Implemented, live verification pending | Adapters cover connection/authentication, libraries, catalogue items, episodes, artwork/playback URLs, progress and playback-session calls through guarded native transport. | `src/lib/mediaServer/`, `src-tauri/src/fetch.rs`, `src/lib/mediaServer/mediaServer.test.ts`; mock responses and native IPC routing are tested. No actual server or browser-to-server session was tested. |
| RSS / Atom podcasts | Verified locally; one source checked live | Guarded native feed fetch, RSS/Atom parsing, subscriptions, OPML import/export, episode cache, playback progress and profile-scoped storage are present. A failed feed no longer creates fictional playable episodes. The current Radiolab public RSS and artwork endpoints were checked; Kinora subscription and playback were not. | `src/lib/podcast/`, `src/state/podcastSubscriptions.ts`, `src/components/PodcastFeedModal.test.tsx`, `src/data/discoveredResources.test.ts`; parser, persistence, profile-scope and rejected-feed tests pass. No episode enclosure was played. |
| OPDS | Implemented, live verification pending | Catalogue parsing, guarded fetch, search and book-detail links are present. | `src/lib/opds/`, `src/screens/BooksScreen.tsx`; parser tests pass. No live catalogue or download was tested. |
| Trakt | Implemented, live verification pending | Device authorization, token handling, scrobbling and watched-history sync are present. | `src/lib/trakt.ts`, `src/lib/trakt.test.ts`; API behavior is mocked. No Trakt account or real synchronization was used. |
| OpenSubtitles | Implemented, live verification pending | Desktop search/download use guarded native requests; the player parses SubRip/WebVTT cues. Provider errors and malformed responses remain distinct from valid empty results. Browser builds use local SRT/VTT files without direct provider requests. | `src/lib/openSubtitles.ts`, `src/lib/native.ts`, `src/lib/subtitles.ts`, `src/components/SubtitleSearchModal.test.tsx`; rejected transport, malformed/empty responses and cue fixtures are covered. No account, live provider request, or native subtitle render was exercised. |
| Google Cast | Partial | Native discovery, HLS handoff and transport status/control are implemented for supported desktop builds. | `src/lib/casting/manager.ts`, `src-tauri/src/lib.rs`; no physical receiver was tested. Browser builds cannot perform native Cast discovery. |
| DLNA / UPnP | Partial | Native LAN discovery, AVTransport handoff and play/pause/volume controls are implemented. Browser mode now reports the desktop requirement rather than claiming playback. | `src-tauri/src/dlna.rs`, `src/lib/casting/manager.ts`, `src/components/CastModal.test.tsx`; local packet/command tests pass. No physical renderer was tested. |
| Kinora client/server handoff | Partial | Paired Kinora clients can discover trusted servers and request playback handoff through the authenticated client/server protocol. | `src/lib/clientSync.ts`, `src-tauri/src/remote_server.rs`, `src/lib/remoteServerSync.test.ts`; local protocol tests exist. No second physical Kinora device was used. |
| AirPlay | Unsupported | The cast manager explicitly returns an unsupported-build error. | `src/lib/casting/manager.ts`. The protocol type alone does not mean AirPlay works. |
| Local media | Partial | Native file scanning and local library state exist; browser dev cannot provide the native filesystem boundary. | `src-tauri/src/local_media.rs`, `src/state/localMedia.test.tsx`; no real local library or native file chooser was exercised in this pass. |
| Internet radio | Implemented, live verification pending | Radio resources are user/catalogue stream addresses and use the app audio player. | `src/screens/RadioScreen.tsx`, `src/lib/playback.ts`; no catalogue stream was contacted or played. |
| Mobile remote | Partial | A separate Android remote app and paired-device command path exist, with scoped capabilities and pairing checks. | `apps/kinora-remote/`, `src-tauri/src/remote_server.rs`; repository tests/build evidence do not establish physical Android operation in this pass. |
| Voice control | Partial | Opt-in speech recognition and command parsing exist; a native Linux speech helper is optional. | `src/lib/voiceCommand.ts`, `src/lib/voiceAndAgent.ts`, `src/lib/capabilities.test.ts`; tests cover parsing and disabled-by-default behavior. No microphone or platform speech runtime was tested. |
| External AI services | Unsupported / not identified | Kinora has a capability-limited local command interface for authorized agents, but no external AI vendor connector was identified in this repository audit. | `src/lib/capabilities.ts`, `src-tauri/src/remote_server.rs`; do not infer an OpenAI or other hosted-agent integration from local agent commands. |
| Home automation | Unsupported / not identified | No Home Assistant or equivalent integration route/adapter was identified. | Repository search found no matching adapter or service path. |
| SyncPlay | Partial | A room-based playback synchronization manager and player controls exist. | `src/lib/syncPlay.ts`, `src/lib/syncPlay.test.ts`; no cross-device session was tested. |

## Reported RTS issue and RTSP distinction

No standalone **RTS** feature name, route, setting, adapter, or protocol handler was found in the application source. The report cannot be mapped to a reproducible defect without knowing which screen or behavior “RTS” refers to.

**RTSP** is a separate protocol. Playlist parsing refuses RTSP stream addresses, and playback reports unsupported schemes. It is not implemented as a playable stream protocol. **RSS** is also separate: it is implemented for podcast feeds and is not a synonym for RTS or RTSP.

## Current verification limits

- No real TMDB, TVmaze, TVDB, Trakt, OpenSubtitles, media-server, IPTV, RSS, or OPDS credentials or accounts were supplied or used.
- No external provider or third-party URL was contacted for this matrix.
- Automated tests use mocks, parser fixtures, in-process tests, or local guarded servers. They are not proof of current third-party availability.
- Native desktop smoke was skipped because the isolated runtime fixture was offline. No television, Android device, DLNA receiver, Cast receiver, microphone, or screen reader was used.
- The original independent 66-finding package remains unavailable and unreconciled. This matrix does not replace it.
