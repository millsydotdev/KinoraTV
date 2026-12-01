# Kinora v0.6.1: Universal Discovery, Media Integrations & Full-App Reliability

**Release Date:** 2026-11-28  
**Channel:** stable

Kinora 0.6.1 adds user-supplied Source Index discovery and expanded Jellyfin/Emby/Plex and Stalker/MAG integration; upgrades the Cinema Player, Live TV dock, and media quality badges; adds Labs feature flags and CSP-safe PDF canvas rendering; and improves updater reliability, backup recovery, artwork loading, privacy, and accessibility.

## New Features

- **Universal User-Supplied Source Index Discovery (Zero Hardcoded Providers):** Replaced all hardcoded third-party IPTV/EPG catalogues with a universal Source Index engine that parses user-supplied GitHub repositories, Markdown tables, JSON manifests, or M3U/XMLTV lists through Kinora's guarded Rust fetcher.
  Validates every extracted URL against SSRF rules before display, imports entries through ordinary playlist and guide flows, and ships with zero hardcoded third-party IPTV or EPG providers anywhere in code or documentation.
- **Jellyfin/Emby/Plex HLS Transcoding & Stalker/MAG Portal Engine:** Completed native HLS transcoding session management for Jellyfin, Emby, and Plex media servers alongside full Stalker/MAG portal authentication, catalogue browsing, and guarded playback.
- **Labs Feature Flags and Subsystem Controls:** Added a Settings Labs area for enabling or disabling experimental features and UI subsystems through a single feature-flag system.

## UI Upgrades

- **Unified Real Media & Stream Quality Badge Engine:** Added consistent, data-driven resolution, HDR, and audio format badges derived strictly from verified metadata and active stream telemetry rather than placeholder labels.
- **Global Z-Index Scale, Sidebar Layout Polish & Portaled Header Overlays:** Introduced a shared CSS z-index layering scale and bottom-chrome clearance offset, fixed collapsed Sidebar clipping and Light theme contrast, and portaled PageHeader search, profile, cast, PIN, and keyboard overlays to document.body.

## Playback Improvements

- **Cinema Player HUD Redesign, Persistent Dock Controls & Playback Engine Stability:** Split high-frequency playback time updates into a dedicated context to prevent app-wide re-renders, redesigned the Cinema Player HUD with a tabbed context drawer, upgraded the Persistent Player Dock with transport controls and persistent loading/error overlays, and fixed Web Audio EQ/visualiser mounting and video/audio mutual exclusion.
  Fixes Rules of Hooks crashes, aspect-ratio letterbox geometry, live mosaic primary-stream suspension, screensaver suppression during active playback, and deterministic server fallback.

## Live TV and EPG

- **Streamlined Two-Row Live TV Toolbar & Unified Single-Dock Playback:** Collapsed stacked Live TV bars into a clean two-row utility header (Date/Time/Filters/Tools + Category Rail) and routed all channel clicks, numeric zapping, and deep links directly into the single Persistent Player Dock.

## Books and Reading

- **CSP-Safe PDF Canvas Reader:** Added a PDF.js canvas reader for local PDF books, with page controls and saved reading progress without weakening Kinora's Content Security Policy.

## Security and Privacy

- **Repository Guardrails, Pre-Commit Hooks & Channel Logo Hygiene:** Added automated repo-guard checks for secrets, CSP, Rust SSRF/no_proxy invariants, 3-way IPC parity, and untracked files, and ensured Genre Browse live cards render exclusively through the guarded ChannelMark path without exposing raw channel URLs.
- **DLNA Discovery and Pairing Hardening:** Restricted DLNA device requests to safe local network addresses, disabled redirects, bounded device-description reads, and made remote pairing fail closed when secure randomness is unavailable.
- **Pinned HTTPS Remote Access and Credential-Safe Source Indexes:** Encrypted LAN remote control and client sync with HTTPS and a persisted server certificate. Native clients verify its SHA-256 fingerprint before sending credentials; the server displays the fingerprint for browser users to verify manually.
  Moved token-bearing Source Index URLs from browser storage to a private native file, bounded Stalker portal response reads, repaired the Docker install-hooks stage, and cleared CI's subtitle-preference false positive.
- **Catalogue and Licence Disclosure Cleanup:** Removed bundled stream references, broadcaster logos, and UK-copyrighted catalogue titles, and corrected licence disclosures across the app and project documentation.

## Performance Improvements

- **Faster Startup and Artwork Cache Coverage:** Improved catalogue startup and artwork caching, including source-provided artwork, to reduce repeated loading across browsing screens.

## Reliability Improvements

- **Signed Updater Discovery and Installation Controls:** Added cached GitHub release discovery with rate-limit handling, stable and prerelease channel controls, signed update installation, and visible update progress in the UI.
- **Transactional Backup Restore and Schema Guard:** Hardened encrypted backup restore with schema validation and native rollback so a failed restore does not leave app data partially changed.

## Bug Fixes

- **Cross-Screen Reliability, Kids Mode, Light Theme & Accessibility Fixes:** Fixed Search library-scope ref matching, Newest sorting, and Kids Mode autocomplete filtering; fixed Library Collections hooks and drag reordering; restored the unreachable Library & History Settings section and live OS theme syncing; fixed Recordings modal dismissal and styling; and eliminated duplicate h1 headings and raw channel logo img elements in Genre Browse.
  Also fixed deep links, keyboard focus restoration, responsive safe-area layouts, player scrubbing, subtitle and audio controls, playback stall recovery, Web Audio lifecycle, screensaver and remote shortcuts, sidebar and header overlays, and Light theme contrast across screens. Updated CI, Docker, and release checks for timezone stability, Windows line endings, Rust 1.100, cached audit tools, and protected PR promotion.

## Engineering and Infrastructure Notes

- **Verified Atomic Release Publishing:** Added staged GitHub release publishing that validates signed platform assets and reachability before publishing the updater manifest, plus build revision metadata, Docker separation, and tighter CI and protected-PR promotion gates. Updated project documentation and README screenshots for the 0.6.1 platform changes.
