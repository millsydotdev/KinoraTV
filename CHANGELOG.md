# Changelog

All notable changes to Kinora are maintained in `src/data/changelog.json` and rendered into this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.0] - Unreleased (snapshot 2026-12-24) (0.7.0 Development Target (Unreleased))

This development branch targets Kinora 0.7.0. The backlog and UI work are ongoing; no public release or completed feature is implied.

### UI Upgrades
- **Notification Center read feedback:** Improved compact Notification Center layout and accessible notification read-state controls.
- **Setup Studio: pick up where you left off:** Setup now brings its steps into a guided workspace, with a checklist, source-specific fields, and Back and Continue controls. Save and leave or set up later, then resume setup from Settings.
- **Clearer pinned and compact sidebar navigation:** Navigation groups, selected pages, and focus states are easier to track in pinned and compact sidebar modes. Closing a focused compact navigation menu with Back or Escape restores focus to its opener.
- **Guide touch targets and Reader navigation:** When touch is the primary input, the Guide keeps the favourite control visible beside the channel. In the Reader, pressing past the first or last chapter keeps your reading position.

### Design Improvements
- **Appearance previews follow system changes:** The material preview and its status follow changes to system display preferences while you edit. Your saved settings stay separate from the preview.

### Audio and Podcasts
- **Audio selections stay with the current profile:** Music and Audiobooks discard unresolved play requests instead of starting them later when the queue changes. Profile-bound Search selections stop if the listener changes before the screen opens.

### Books and Reading
- **Bookshelf storage and recovery:** Existing saved books are retained when the bookshelf reaches capacity, instead of silently evicting them.

### Server and Devices
- **Clearer input and voice feedback:** Controller setup distinguishes an unavailable scan from an empty result. Voice search identifies reported permission, microphone and speech service failures and offers typed search.
- **Paired rooms show which players confirmed a command:** With SyncPlay enabled and a compatible server, open the same on-demand video on each device and consent to join a room. The host can share playback controls and transfer hosting to another member.

### Source Integrations
- **Retire outdated connection results:** Changes to library availability and metadata consent retire pending lookups. Room membership controls check whether the original session still owns a reply.

### Reliability Improvements
- **Release note acknowledgement recovery:** Release note choices now remain open if storage refuses the acknowledgement, so a user can retry without losing their choice.
- **Setup checks saved progress before retrying:** If a setup save fails, Retry keeps your intended step. If the saved checkpoint has changed elsewhere, Setup stops and explains how to reopen the newer progress.
- **Device discovery and recording feedback:** A failed device search has a separate message from an empty scan. Recording protection changes report the result for the selected recording.
- **Paired libraries retire old profile data:** Changing the active profile or Kids mode retires the previous connection. An older sync response can no longer restore the previous profile's library.

### Developer and Infrastructure Improvements
- **Development Version Target:** Development now targets 0.7.0; the existing stable release and main branch are unchanged.
- **Structured changelog transaction and review workflow:** Reviewed, version-bound change fragments feed the offline app history and release documents through the same generator.
- **Require Visual Acceptance in Promotion Readiness:** Promotion readiness now requires the exact CI attempt to include a successful visual acceptance job.
- **Source inventory and desktop target checks:** The production inventory links controls and native calls to source revisions. Desktop package verification rejects mismatched target names and repeated asset assignments.

---

## [0.6.2] - 2026-12-01 (Dependency Refresh and Release Readiness)

Kinora 0.6.2 refreshes frontend, Rust, container, and GitHub Actions dependencies, fixes a download cancellation race, and blocks release builds while Dependabot updates or dependency audits are outstanding.

### Bug Fixes
- **Download Cancellation and Late Network Errors:** Cancelled and paused downloads keep their correct status if an in-flight request later fails.

### Developer and Infrastructure Improvements
- **Frontend, Rust, Container, and CI Dependency Refresh:** Updated 11 frontend packages, Tauri and other Rust dependencies, resvg 0.50.0, GitHub Actions, and container bases to Node 24, Ubuntu 26.04, and Python 3.15.
- **Release Dependency Readiness Gate:** Production release builds stop when Dependabot updates remain open or npm and Rust dependency audits fail.

---

## [0.6.1] - 2026-11-28 (Universal Discovery, Media Integrations & Full-App Reliability)

Kinora 0.6.1 adds user-supplied Source Index discovery and expanded Jellyfin/Emby/Plex and Stalker/MAG integration; upgrades the Cinema Player, Live TV dock, and media quality badges; adds Labs feature flags and CSP-safe PDF canvas rendering; and improves updater reliability, backup recovery, artwork loading, privacy, and accessibility.

### New Features
- **Universal User-Supplied Source Index Discovery (Zero Hardcoded Providers):** Replaced all hardcoded third-party IPTV/EPG catalogues with a universal Source Index engine that parses user-supplied GitHub repositories, Markdown tables, JSON manifests, or M3U/XMLTV lists through Kinora's guarded Rust fetcher.
- **Jellyfin/Emby/Plex HLS Transcoding & Stalker/MAG Portal Engine:** Completed native HLS transcoding session management for Jellyfin, Emby, and Plex media servers alongside full Stalker/MAG portal authentication, catalogue browsing, and guarded playback.
- **Labs Feature Flags and Subsystem Controls:** Added a Settings Labs area for enabling or disabling experimental features and UI subsystems through a single feature-flag system.

### UI Upgrades
- **Unified Real Media & Stream Quality Badge Engine:** Added consistent, data-driven resolution, HDR, and audio format badges derived strictly from verified metadata and active stream telemetry rather than placeholder labels.
- **Global Z-Index Scale, Sidebar Layout Polish & Portaled Header Overlays:** Introduced a shared CSS z-index layering scale and bottom-chrome clearance offset, fixed collapsed Sidebar clipping and Light theme contrast, and portaled PageHeader search, profile, cast, PIN, and keyboard overlays to document.body.

### Playback Improvements
- **Cinema Player HUD Redesign, Persistent Dock Controls & Playback Engine Stability:** Split high-frequency playback time updates into a dedicated context to prevent app-wide re-renders, redesigned the Cinema Player HUD with a tabbed context drawer, upgraded the Persistent Player Dock with transport controls and persistent loading/error overlays, and fixed Web Audio EQ/visualiser mounting and video/audio mutual exclusion.

### Live TV and EPG
- **Streamlined Two-Row Live TV Toolbar & Unified Single-Dock Playback:** Collapsed stacked Live TV bars into a clean two-row utility header (Date/Time/Filters/Tools + Category Rail) and routed all channel clicks, numeric zapping, and deep links directly into the single Persistent Player Dock.

### Books and Reading
- **CSP-Safe PDF Canvas Reader:** Added a PDF.js canvas reader for local PDF books, with page controls and saved reading progress without weakening Kinora's Content Security Policy.

### Security and Privacy
- **Repository Guardrails, Pre-Commit Hooks & Channel Logo Hygiene:** Added automated repo-guard checks for secrets, CSP, Rust SSRF/no_proxy invariants, 3-way IPC parity, and untracked files, and ensured Genre Browse live cards render exclusively through the guarded ChannelMark path without exposing raw channel URLs.
- **DLNA Discovery and Pairing Hardening:** Restricted DLNA device requests to safe local network addresses, disabled redirects, bounded device-description reads, and made remote pairing fail closed when secure randomness is unavailable.
- **Pinned HTTPS Remote Access and Credential-Safe Source Indexes:** Encrypted LAN remote control and client sync with HTTPS and a persisted server certificate. Native clients verify its SHA-256 fingerprint before sending credentials; the server displays the fingerprint for browser users to verify manually.
- **Catalogue and Licence Disclosure Cleanup:** Removed bundled stream references, broadcaster logos, and UK-copyrighted catalogue titles, and corrected licence disclosures across the app and project documentation.

### Performance Improvements
- **Faster Startup and Artwork Cache Coverage:** Improved catalogue startup and artwork caching, including source-provided artwork, to reduce repeated loading across browsing screens.

### Reliability Improvements
- **Signed Updater Discovery and Installation Controls:** Added cached GitHub release discovery with rate-limit handling, stable and prerelease channel controls, signed update installation, and visible update progress in the UI.
- **Transactional Backup Restore and Schema Guard:** Hardened encrypted backup restore with schema validation and native rollback so a failed restore does not leave app data partially changed.

### Bug Fixes
- **Cross-Screen Reliability, Kids Mode, Light Theme & Accessibility Fixes:** Fixed Search library-scope ref matching, Newest sorting, and Kids Mode autocomplete filtering; fixed Library Collections hooks and drag reordering; restored the unreachable Library & History Settings section and live OS theme syncing; fixed Recordings modal dismissal and styling; and eliminated duplicate h1 headings and raw channel logo img elements in Genre Browse.

### Developer and Infrastructure Improvements
- **Verified Atomic Release Publishing:** Added staged GitHub release publishing that validates signed platform assets and reachability before publishing the updater manifest, plus build revision metadata, Docker separation, and tighter CI and protected-PR promotion gates. Updated project documentation and README screenshots for the 0.6.1 platform changes.

---

## [0.6.0] - 2026-11-26 (Complete Media Platform, Central Server & Multi-Device Experience)

Kinora 0.6.0 expands the standalone desktop app into a complete multi-device media platform with an optional headless Kinora Server, a touch-optimised mobile web remote, a virtualised Live TV guide, a CSP-safe EPUB/PDF canvas reader, guarded Jellyfin/Emby/Plex transport, full native transactional encrypted backups, opt-in prerelease update discovery, and a structured in-app release history.

### New Features
- **Automatic Update Notifications, Signed Updater & Offline What's New:** Receive non-intrusive update notifications when a signed GitHub release is available, toggle background checks, switch between Stable and opt-in Pre-release channels, review release notes, verify Minisign signatures before installing, restart cleanly to apply, and browse full version history offline.

### UI Upgrades
- **Cinematic Home Stage & Full-Width Layouts:** Redesigned Home with a widescreen featured spotlight, Quick Jump navigation ribbon, curated rails, and a collapsible companion hub, while expanding Live TV, Movies, Search, and Settings to use the full viewport width.
- **10-Foot Television Mode, Gamepad & Remote Navigation:** Switch cleanly between Desktop and 10-foot TV layouts with D-pad spatial focus navigation, gamepad support, clear focus indicators, and 4K television scaling.

### Playback Improvements
- **Persistent Universal Player Dock & Sleep Timer HUD:** Keep live channels and videos playing in a compact dock while browsing other screens, with one-click expand to full screen, audio/subtitle controls, DASH format detection, and an on-screen sleep timer countdown.

### Live TV and EPG
- **High-Scale Virtualised Live TV Guide & Multi-Tier Matching:** Browse 10,000+ channels smoothly with 2D virtualised rows and time-windowing, improved multi-tier XMLTV channel matching, custom bouquets, catch-up playback, and DVR series recording rules.

### Movies and Series
- **Unified Movies, Series & Real-Time Local Media Libraries:** Browse movies and series across Xtream Codes providers, Jellyfin/Emby/Plex media servers, and local video folders with automatic folder change detection, smart collections, and cross-source deduplication.

### Audio and Podcasts
- **Guarded Podcast RSS Subscriptions & Episode Progress:** Subscribe directly to RSS and Atom podcast feeds through Kinora's guarded native fetcher, resume in-progress episodes, mark episodes played, and queue audio in the persistent audio bar.

### Books and Reading
- **Real EPUB, CSP-Safe PDF Canvas Reader & OPDS Browser:** Open local EPUB, PDF, Markdown, HTML, and plain text books directly inside Kinora with a PDF.js canvas viewer (page controls, zoom, and saved page progress), a table of contents, multiple bookmarks, customisable reading themes, and an OPDS catalogue browser.

### AI and Automation
- **Unified Capability Layer, AI Controls & Opt-In Push-to-Talk Voice:** Operate playback, channel tuning, EPG queries, search, and device checks through one capability-gated service shared by the UI, remote, authorised AI agents, and strictly opt-in push-to-talk voice input.

### Server and Devices
- **Standalone, Central Server & Client Operating Modes:** Run Kinora independently on one device, host an always-on headless Kinora Server (desktop, Linux systemd service, or Docker), or connect household clients with automatic LAN discovery and guarded stream proxying.

### Mobile Remote
- **Touch Mobile Web Remote with QR Pairing, EPG & Media Control:** Control Kinora from any phone or tablet on your local network using a 6-digit PIN or QR code, featuring a D-pad, interactive seek bar, mobile keyboard, live TV Guide browser, and one-tap media playback.

### Synchronisation
- **Conflict-Safe Cross-Device Watch Progress & Library Sync:** Synchronise favourites, watchlists, and Continue Watching progress across connected Kinora clients in real time over Server-Sent Events without letting stale offline devices overwrite newer progress.

### Artwork and Discovery
- **Dedicated Genre Artwork Collection & 5-Stage Artwork Pipeline:** Replaced generic geometric genre placeholders with dedicated cinematic genre artwork across parent genres and subgenres, backed by a 5-stage artwork resolver and custom artwork library.

### Security and Privacy
- **API Rate Limiting, Guarded Media Server & Feed Fetching, and Profile Isolation:** Added sliding-window API rate limiting on Kinora Server, routed Jellyfin/Emby/Plex and podcast/OPDS network requests through Rust's guarded no-redirect anti-SSRF fetcher, updated vulnerable Rust crates (cookie, url), isolated profile libraries, and hardened parental PIN hashing.

### Reliability Improvements
- **Full Encrypted Backup, Migration Wizard & Native Transactional Rollback:** Back up preferences, sources, guides, bouquets, DVR rules, podcasts, reading progress, and non-secret platform settings into an AES-256-GCM encrypted archive with SHA-256 verification and full rollback across frontend and native Rust stores if restoration fails.

### Bug Fixes
- **Cache Clearing, QR Encoding, Sidebar Contrast & Routing Fixes:** Fixed artwork cache clearing in Settings to invoke native storage cleanup, corrected QR code Reed-Solomon format bits for reliable phone scanning, elevated sidebar contrast, and unified BrowserRouter navigation across voice and remote commands.
- **Bottom Navigation Hint Bar Containment & Sidebar Clearance:** Anchored the TV mode bottom navigation hint bar strictly to the bottom-right of the main content viewport using the dynamic shell inset so it never overlaps the expanded, collapsed, or drawer sidebar, clears the persistent audio bar, and hides automatically when overlays or playback views are open.
- **TV Series Poster Framing, Image Loading & Genre Artwork Consistency:** Fixed poster image loading stalls, moved TV show poster captions cleanly below 2:3 artwork, enforced top-weighted poster framing and aspect-aware fitting across series and detail screens, fixed Home Explore Genres card sizing, unified genre tabs across Movies and TV Shows, and added automatic legacy genre cache migration.

### Developer and Infrastructure Improvements
- **Atomic Release Publishing, Build-Revision Detection & Automated Promotion:** Added atomic two-stage GitHub Release publishing (verifying HTTP 200 reachability of all platform assets before publishing latest.json), build-commit and timestamp revision metadata for safe maintenance refresh detection, gated branch-to-main promotion, container health verification before GHCR publish, full release verification (latest.json, Minisign, SHA256SUMS, CycloneDX SBOM with commit provenance), and a zero-GUI headless server Docker image.

---

## [0.5.0] - 2026-11-15 (Public Desktop Release Candidate)

Established Kinora's public desktop release pipeline, signed Tauri 2 updater verification, multi-platform packaging matrices, and authentic cinematic card artwork.

### New Features
- **Signed Multi-Platform Updater & Release Automation:** Introduced Tauri 2 updater checks against signed GitHub release manifests across Linux (DEB, RPM, AppImage), Windows (NSIS, MSI), and macOS (Apple Silicon and Intel DMG).

### Artwork and Discovery
- **Home Recommendation Card Visual Parity:** Restored authentic reference artwork across the Recommended for You rail with consistent 220x185 tile framing.

### Security and Privacy
- **Kinora Proprietary Source-Available Licence & Attribution:** Published Kinora under an explicit All Rights Reserved source-available licence with creator attribution to millsydotdev in Settings > About and project documentation.
- **Guarded Update Manifests & Secret Hygiene:** Enforced HTTPS-only update manifest fetching with anti-SSRF destination checks and completed full working-tree secret verification.

---

## [0.1.0] - 2026-11-15 (Release Candidate Preparation)

Delivered multi-platform packaging, unified notifications, macOS hardened runtime support, and Windows atomic persistence fixes.

### UI Upgrades
- **Unified Notification Drawer & Toast Routing:** Connected ephemeral toast alerts with a persistent notification history drawer and unread badge counter.

### Security and Privacy
- **Salted Parental PIN & Memory-Only Stream Handles:** Protected parental controls with salted hashing and automatic lockout while keeping upstream stream credentials behind opaque local handles.

### Bug Fixes
- **Cross-Platform Atomic Storage & CSS Build Stability:** Fixed Windows directory sync handling during atomic saves and resolved CSS minification syntax issues in production builds.

### Developer and Infrastructure Improvements
- **Cross-Platform Installers & SHA-256 Checksum Pipeline:** Configured Linux, Windows, and macOS bundle targets with automated GitHub Actions release workflows and SHA-256 verification.

---

## [0.0.9] - 2026-11-01 (First-Run Onboarding & Honest Sample Mode)

Introduced a skippable first-run setup flow with country playlist selection and clear separation between real sources and optional sample data.

### New Features
- **Guided First-Run Setup & Sample Mode Separation:** Added step-by-step playlist and guide onboarding and ensured demo content is opt-in only and clearly labelled.

---

## [0.0.8] - 2026-10-29 (Reliability, Timezone & Test Hardening)

Hardened guide schedule handling across daylight saving transitions and expanded automated Vitest and Rust test coverage.

### Reliability Improvements
- **Timezone-Safe Guide Scheduling & Expanded Test Suites:** Added clock-independent schedule calculations for 23-hour and 25-hour daylight saving days and expanded automated test coverage.

---

## [0.0.7] - 2026-10-29 (Public Playlist Discovery Catalogue)

Added Discovery browsing for public playlist directories with explicit user confirmation before importing any playlist.

### Source Integrations
- **Public Playlist Discovery:** Browse curated public country and category playlists and import chosen sources through Kinora's standard guarded M3U pipeline.

---

## [0.0.6] - 2026-10-28 (XMLTV Electronic Programme Guide)

Implemented a pure Rust XMLTV parser with entity-attack protection and channel matching for live TV schedules.

### Live TV and EPG
- **Guarded XMLTV Parser & Channel Matching:** Import XMLTV and gzipped XMLTV guides by URL or file with DTD expansion attack refusal and flexible channel matching.

---

## [0.0.5] - 2026-10-27 (Atomic Local Persistence)

Added atomic local storage for saved sources with strict POSIX permissions and non-destructive corrupt-file recovery.

### Reliability Improvements
- **Atomic Source Persistence & Recovery:** Saved sources use atomic temp-file renames with restricted permissions (0700/0600) and move damaged files aside without deletion.

---

## [0.0.4] - 2026-10-27 (Guarded Native HLS Playback)

Implemented the native kstream protocol and HLS playlist rewriter so upstream stream URLs never leak to the webview.

### Playback Improvements
- **Native Guarded HLS Rewriter & Playback:** Streams play through opaque local handles with bounded session budgets, cancellation on channel switch, and DRM refusal.

---

## [0.0.3] - 2026-10-25 (Live TV Playlist Integration)

Connected imported M3U playlist channels to the Live TV guide, category filters, and channel browsing screens.

### Live TV and EPG
- **M3U Channels in Live TV & Categories:** Imported M3U playlists populate Live TV channels, group chips, and channel search cleanly.

---

## [0.0.2] - 2026-10-25 (Rust M3U Parser & Anti-SSRF HTTP Client)

Added native Rust M3U parsing and a guarded HTTP client enforcing direct connections and private network refusal.

### Security and Privacy
- **Guarded Native M3U Ingestion:** Added bounded M3U parsing in Rust with no-proxy direct fetching, DNS/redirect SSRF checks, and credential-free errors.

---

## [0.0.1] - 2026-10-22 (Initial Desktop UI Baseline)

Initial React 19 and TypeScript desktop media interface prototype.

### New Features
- **Initial Kinora Desktop Interface:** Established the React 19 and TypeScript interface foundation for Live TV, movies, series, and library views.
