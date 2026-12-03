<div align="center">

<img src="src-tauri/icons/256x256.png" alt="Kinora application icon" width="84" height="84" />

# Kinora

**A native desktop TV, cinema, audio, and local media platform built with Rust, Tauri 2, React 19, and TypeScript.**

[![Latest Release](https://img.shields.io/github/v/release/millsydotdev/KinoraTV?style=flat-square&color=e50d24&label=release)](https://github.com/millsydotdev/KinoraTV/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/millsydotdev/KinoraTV/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white)](https://github.com/millsydotdev/KinoraTV/actions/workflows/ci.yml)
[![Docker](https://img.shields.io/github/actions/workflow/status/millsydotdev/KinoraTV/docker.yml?branch=main&style=flat-square&label=docker&logo=docker&logoColor=white)](https://github.com/millsydotdev/KinoraTV/actions/workflows/docker.yml)
[![Downloads](https://img.shields.io/github/downloads/millsydotdev/KinoraTV/total?style=flat-square&color=1b2332)](https://github.com/millsydotdev/KinoraTV/releases)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS-1b2332?style=flat-square)](#installation)
[![License: MIT](https://img.shields.io/badge/license-MIT-1b2332?style=flat-square)](LICENSE)

<br />

[Download](https://github.com/millsydotdev/KinoraTV/releases/latest) · [Features](#features) · [Screenshots](#screenshots) · [Supported Sources](#supported-sources-and-integrations) · [Architecture](#architecture-and-security) · [Development](#development) · [Contributing](#contributing) · [Docs](#documentation)

<br />

<a href="docs/images/kinora-home.png">
  <img src="docs/images/kinora-home.png" alt="Kinora desktop Home screen showing live broadcast hero, active channels, and navigation sidebar" width="100%" />
</a>

<sub>Captured directly from the native Kinora Linux desktop application with real broadcast playlists and XMLTV programme guides.</sub>

</div>

---

## About Kinora

Kinora brings live television, programme guides, on-demand films and series, local media folders, internet radio, podcasts, and ebooks into a single native desktop application.

Everything stays local on your own machine. Network requests, HLS stream proxying, XMLTV parsing, artwork caching, and AES-256-GCM backups run inside the Rust shell behind strict anti-SSRF guards and a locked-down Content Security Policy. Run Kinora standalone on one computer, or pair household desktop clients and phone browsers with the optional headless `kinora-server` binary on a Linux host, NAS, or Docker container.

> [!IMPORTANT]
> **Bring your own media:** Kinora does not host, bundle, or sell television channels, films, or streams. You supply the playlists, guides, servers, or local folders you are authorised to access.

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Live TV &amp; Virtualised EPG</strong><br />
      2D row- and time-virtualised guide built for 10,000+ channels, multi-tier XMLTV matching (exact ID, <code>@feed</code>, country-verified loose key, and manual overrides), custom bouquets, catch-up playback, and DVR series rules.
    </td>
    <td width="50%" valign="top">
      <strong>Movies &amp; TV Series</strong><br />
      Unified browsing across Xtream Codes providers, guarded Jellyfin/Emby/Plex servers, local folders, and open preservation archives with cross-source deduplication, per-profile progress, and cast metadata.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Guarded Playback &amp; Real Telemetry</strong><br />
      Memory-only Rust <code>kstream://</code> HLS proxy with 128-bit handles, live-detected resolution/HDR/codec/audio quality badges, persistent Picture-in-Picture dock, audio/subtitle track switching, and honest system codec diagnostics.
    </td>
    <td width="50%" valign="top">
      <strong>Audio, Podcasts &amp; Built-In Reader</strong><br />
      Live internet radio directory, guarded RSS/Atom podcast subscriptions with resume and played state, persistent mini audio bar, OPDS catalogue browsing, and an EPUB, Markdown, HTML, plain text, and CSP-safe PDF.js canvas reader.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Desktop, 10-Foot TV Mode &amp; Remote</strong><br />
      Switch between Desktop and living-room TV Mode with <code>Ctrl+Shift+T</code> (<code>Cmd+Shift+T</code> on macOS), navigate via keyboard, D-pad, or gamepad, or pair any phone/tablet over LAN with a 6-digit PIN or QR code.
    </td>
    <td width="50%" valign="top">
      <strong>Server Mode, Backups &amp; Signed Updates</strong><br />
      Deploy headless <code>kinora-server</code> (Linux, Raspberry Pi, systemd, Docker) with SSE LAN sync, export AES-256-GCM encrypted backups with SHA-256 rollback, and verify updates via Minisign signatures.
    </td>
  </tr>
</table>

---

## Screenshots

Select any image to inspect it at full resolution.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/live-tv-guide.png"><img src="docs/images/screenshots/live-tv-guide.png" alt="Virtualised Live TV Guide (EPG) showing live channels and programme grid" width="100%" /></a>
      <br />
      <strong>Live TV Guide (EPG)</strong>: Virtualised schedule grid for 10,000+ channels with time jump and category filters.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/movies.png"><img src="docs/images/screenshots/movies.png" alt="Movies screen with featured hero and 2:3 theatrical poster cards" width="100%" /></a>
      <br />
      <strong>Movies</strong>: Featured cinema hero, unobstructed 2:3 poster rails, genre browsing, and provider integration.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/movie-detail.png"><img src="docs/images/screenshots/movie-detail.png" alt="Movie detail page with theatrical poster, backdrop, synopsis, and technical specifications" width="100%" /></a>
      <br />
      <strong>Movie Detail</strong>: Full synopsis, cast, playback actions, real format badges, watchlist toggle, and custom artwork.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/tv-mode-home.png"><img src="docs/images/screenshots/tv-mode-home.png" alt="10-foot TV Mode Home screen with bottom-right remote navigation legend" width="100%" /></a>
      <br />
      <strong>10-Foot TV Mode</strong>: Scaled living-room interface with spatial D-pad/gamepad focus and remote hints.
    </td>
  </tr>
</table>

<details>
<summary><strong>View 8 more screenshots</strong> (Channels, Series, Discover, Library, Audio, Settings, Sources)</summary>

<br />

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/live-tv-channels.png"><img src="docs/images/screenshots/live-tv-channels.png" alt="Live TV Channels grid with programme artwork and multi-server indicators" width="100%" /></a>
      <br />
      <strong>Live TV Channels</strong>: Deduplicated channels by country, provider, or category with programme art and server counts.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/series-posters.png"><img src="docs/images/screenshots/series-posters.png" alt="TV Shows poster grid with unobstructed captions below 2:3 series artwork" width="100%" /></a>
      <br />
      <strong>TV Shows &amp; Series</strong>: Top-weighted 2:3 series posters with unobstructed captions and season browsing.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/series-detail.png"><img src="docs/images/screenshots/series-detail.png" alt="Series detail page with season selector, poster art, and episode list" width="100%" /></a>
      <br />
      <strong>Series Detail</strong>: Season selectors, episode progress tracking, and role-matched episode stills.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/discover-genres.png"><img src="docs/images/screenshots/discover-genres.png" alt="Discover screen with canonical genre collections and category filters" width="100%" /></a>
      <br />
      <strong>Discover &amp; Genres</strong>: Unified genre collections across films, series, live TV, audio, and books.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/media-library.png"><img src="docs/images/screenshots/media-library.png" alt="Media Library showing viewing metrics and saved sources" width="100%" /></a>
      <br />
      <strong>Media Library</strong>: Local folders, saved resources, watchlists, favourites, custom artwork, and per-profile metrics.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/audio-radio.png"><img src="docs/images/screenshots/audio-radio.png" alt="Internet Radio and spoken audio catalogue" width="100%" /></a>
      <br />
      <strong>Audio, Radio &amp; Podcasts</strong>: Live internet radio, RSS/Atom podcast subscriptions, and persistent audio bar.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/settings.png"><img src="docs/images/screenshots/settings.png" alt="Settings screen showing themes, accent colours, and layout modes" width="100%" /></a>
      <br />
      <strong>Appearance &amp; Settings</strong>: Six themes (Dark, Midnight, Dim, Slate, OLED, Light), contrast-checked accents, EPG, backup, and updater controls.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/sources.png"><img src="docs/images/screenshots/sources.png" alt="Sources screen listing configured public playlists and XMLTV guides" width="100%" /></a>
      <br />
      <strong>Sources Management</strong>: Manage M3U playlists, XMLTV guides, refresh schedules, user-supplied Source Indexes, and media servers in one view.
    </td>
  </tr>
</table>

</details>

---

## Supported Sources and Integrations

| Source / Integration | Status | Notes and Limitations |
|---|---|---|
| **M3U / M3U8 Playlists** (URL or local file) | `Complete` | Parsed in Rust (up to 25 MB / 50,000 channels), saved locally, refreshed at startup. HLS, MPEG-DASH, direct media, and MPEG-TS streams play through the guarded `kstream` path; RTMP, RTSP, UDP, and DRM are refused explicitly. |
| **XMLTV Guides** (`.xml` / `.xml.gz` URL or file) | `Complete` | Parsed with `quick-xml` (DTD loading and custom entities disabled; 64 MB download / 128 MB decompressed cap). Cached per guide for offline startup. |
| **User Source Indexes** (GitHub / Markdown / JSON) | `Complete` | Paste any public GitHub repository, Markdown table index, JSON manifest, or playlist/guide list URL in Discovery to browse a private native cache and import entries on demand. Token-bearing URLs stay out of browser-readable storage. Zero hardcoded third-party playlists bundled. |
| **Xtream Codes API Providers** | `Complete` | Live TV, VOD movies, series, and EPG via guarded native Rust commands; credentials never exposed in URLs or logs. |
| **Local Media Folders** | `Complete` | Scans local video, audio, and book directories with change detection and bounded Range streaming via `kinora-server`. |
| **Podcast RSS / Atom &amp; OPDS** | `Complete` | Fetched through Rust's guarded native fetcher with episode progress and book catalogue browsing. |
| **Jellyfin / Emby / Plex** | `Complete` | Guarded native transport (GET/POST/DELETE), authentication, library discovery, real stream specs, Direct Play and server-side HLS transcoding session control with clean transcode stop, and watch progress sync. |
| **Stalker / MAG Portals** | `Complete` | Multi-variant portal endpoint auto-discovery (`/portal.php`, `/server/load.php`, `/stalker_portal/server/load.php`), automatic token refresh on expiry, live TV, paginated VOD, short EPG, catch-up link generation, and auto-reconnect. |

---

## Installation

### Desktop Packages

Signed installers, checksums (`SHA256SUMS.txt`), Minisign `.sig` files, a CycloneDX SBOM (`kinora-sbom.json`), and `latest.json` are published on [GitHub Releases](https://github.com/millsydotdev/KinoraTV/releases/latest).

| Platform | Package Formats | Requirements | Webview Engine |
|---|---|---|---|
| **Linux (x86_64)** | `.rpm`, `.deb`, `.AppImage` | WebKitGTK 4.1, GTK 3, OpenSSL 1.1/3.0 | WebKitGTK 2.44+ |
| **Windows (x64)** | `.exe` (NSIS), `.msi` (WiX) | Windows 10 (1809+) or Windows 11 | Microsoft Edge WebView2 |
| **macOS (Apple Silicon &amp; Intel)** | `.dmg`, `.app.tar.gz` | macOS Catalina 10.15 or later | Apple WebKit (WKWebView) |

> [!TIP]
> **Linux video codecs:** WebKitGTK decodes video via host GStreamer plugins. Verify what your system supports inside Kinora under **Settings > Playback &amp; Video > What this system can play**.

<details>
<summary>Install Linux GStreamer codec packages (Fedora, Ubuntu/Debian, Arch)</summary>

```bash
# Fedora
sudo dnf install -y gstreamer1-plugin-openh264 gstreamer1-plugins-good

# Ubuntu / Debian
sudo apt-get install -y gstreamer1.0-libav gstreamer1.0-plugins-good

# Arch Linux
sudo pacman -S gst-plugin-openh264 gst-plugins-good
```

</details>

### Headless Kinora Server (Optional)

Run the zero-GUI `kinora-server` binary on a Linux host, NAS, Raspberry Pi, or Docker container for shared sources and local media Range streaming (full guide: [docs/SERVER-DEPLOYMENT.md](docs/SERVER-DEPLOYMENT.md)):

```bash
docker compose up -d --build server
```

### Quick Start

1. **Add Sources:** Open **Sources > + Add Source** for M3U playlists, XMLTV guides, Xtream/Stalker portals, or Jellyfin/Emby/Plex servers, or open **Sources > Discovery** to browse any user-supplied GitHub repo, Markdown list, or JSON source index.
2. **Add Local Folders:** Open **Settings > Local Media Libraries** to index local films, series, audio, or EPUB/PDF books.
3. **Toggle TV Mode:** Click the TV icon in the header or press `Ctrl+Shift+T` (`Cmd+Shift+T` on macOS). Press `Ctrl+B` to collapse the sidebar.
4. **Pair the Mobile Remote:** Open **Settings > Shortcuts &amp; Remote**, enable the local server, and scan the QR code or enter the 6-digit PIN from any phone on the same Wi-Fi.
5. **Back Up Your Setup:** Export an AES-256-GCM encrypted backup under **Settings > Advanced > Backup &amp; Migration**.

For playback headers, EPG matching, and storage recovery, see [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

---

## Architecture and Security

```mermaid
flowchart LR
  UI["React 19 + TypeScript UI\n(src/ · Vite bundle)"]
  IPC["Typed IPC Bridge\n(src/lib/native.ts)"]
  SHELL["Rust + Tauri 2 Shell\n(src-tauri/)"]
  FETCH["Guarded HTTP Fetcher\n(fetch.rs · no_proxy · anti-SSRF)"]
  STREAM["kstream:// HLS Proxy\n(stream.rs · 128-bit handles)"]
  STORE["Atomic Local Stores\n(0700 dir · 0600 files)"]

  UI <-->|Validated JSON IPC| IPC
  IPC <-->|Allow-listed Capabilities| SHELL
  UI -->|MSE / hls.js| STREAM
  SHELL --> FETCH
  SHELL --> STREAM
  SHELL --> STORE
```

- **Strict IPC &amp; Capability Boundary:** `src/lib/native.ts` is the sole React-to-Rust bridge. Every command is deny-by-default in `src-tauri/build.rs` and explicitly allow-listed in `src-tauri/capabilities/default.json` (verified by `npm run guard`).
- **Direct Anti-SSRF Networking:** All remote playlist, guide, logo, and stream fetches route through `src-tauri/src/fetch.rs` with `no_proxy()` enforced, guarded DNS resolution blocking loopback/private/CGNAT/multicast/reserved IPs, per-redirect revalidation (max 5 hops), no `Referer`, bounded limits, and host-only errors that never leak paths, queries, or tokens.
- **Memory-Only Stream Handles:** Upstream stream URLs never enter the webview DOM or disk. `open_stream` returns an opaque `kstream://localhost/<128-bit handle>` that rewrites HLS manifests and cancels in-flight fetches on switch or close.
- **Strict Content Security Policy:** `tauri.conf.json` locks down scripts, fonts, and media (`connect-src kstream://localhost`, `media-src blob:`). Logos and artwork are fetched through guarded Rust commands and validated as raster bytes.

> [!NOTE]
> **Storage &amp; Known Limitations:** Sources and guides are stored atomically (`0700`/`0600`) under `<app data>/sources/sources.json` (Linux: `~/.local/share/io.github.millsydotdev.kinora/sources/`). Playlist and guide addresses are AES-GCM encrypted with a per-installation derived key; copied data without the original machine identifier cannot be decrypted. This is not OS-keychain protection and does not protect against software running as the same user. Exclude this folder from untrusted cloud sync tools if you do not want source metadata synced (see [docs/PRIVACY.md](docs/PRIVACY.md)). Because `no_proxy()` and private-IP guards are mandatory in release builds, corporate proxy-only networks and LAN-only tuners are not supported by the public fetcher. Kinora does not support DRM streams.

---

## Development

**Prerequisites:** Node.js `22+` (`.nvmrc` included), npm `10+`, and Rust `1.90+` (`clippy` and `rustfmt`). Linux x86_64 development and packaging also build the offline English speech helper from pinned whisper.cpp source and include its verified 31 MiB model. The helper uses a local PulseAudio or PipeWire Pulse socket; microphone speech is unavailable on Linux systems without that socket.

<details>
<summary>Platform build dependencies (Fedora, Ubuntu/Debian, macOS, Windows)</summary>

- **Fedora:** `sudo dnf install webkit2gtk4.1-devel openssl-devel curl file libayatana-appindicator-gtk3-devel librsvg2-devel gtk3-devel libsoup3-devel javascriptcoregtk4.1-devel patchelf rpm-build cmake pkgconf-pkg-config pulseaudio-libs-devel`
- **Ubuntu / Debian:** `sudo apt-get install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev patchelf rpm build-essential curl cmake pkg-config libpulse-dev`
- **macOS / Windows:** Follow [Tauri 2 Prerequisites](https://v2.tauri.app/start/prerequisites/)

</details>

```bash
npm install                  # Install dependencies, Tauri CLI, and .githooks/
npm run doctor               # Read-only check for local development readiness
npm run dev                  # Run React UI in a browser at http://localhost:5199
npm run tauri:dev            # Launch native desktop app in development mode
npm run tauri:dev:staging    # Launch isolated staging desktop app
npm run guard                # Run repo guardrails (untracked files, secrets, CSP, IPC, SSRF)
npm run typecheck            # Run TypeScript compiler checks (tsc -b)
npm test                     # Run Vitest frontend test suite
npm run test:rust            # Run Rust unit and integration tests (cargo test)
bash scripts/ci-local.sh     # Run full CI parity suite (multi-TZ, clippy, fmt, audits)
npm run tauri:build          # Build native release binary and platform packages
```

---

## Documentation

| Document | Purpose |
|---|---|
| [CONTRIBUTING.md](CONTRIBUTING.md) | Fork-and-PR workflow, coding standards, local checks, and ways to contribute |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Developer onboarding, prerequisites, environment setup, and local commands |
| [AGENTS.md](AGENTS.md) &amp; [.agents/README.md](.agents/README.md) | Architecture invariants and portable, tool-agnostic AI contributor protocols |
| [DOCKER.md](DOCKER.md) | Multi-stage Docker builds, mock IPTV/EPG fixtures, and Compose services |
| [DEVOPS.md](DEVOPS.md) | CI/CD workflows, GHCR images, supply-chain security, and release gates |
| [STAGING.md](STAGING.md) | Isolated staging identifiers, data directories, and staging builds |
| [docs/SERVER-DEPLOYMENT.md](docs/SERVER-DEPLOYMENT.md) | Deploying headless `kinora-server` via Docker, binary, or Linux `systemd` |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Codec setup, stream headers, EPG matching, and storage recovery |
| [docs/PRIVACY.md](docs/PRIVACY.md) | Local-only data handling, credential boundaries, and residual risk notes |
| [docs/RELEASE-READINESS.md](docs/RELEASE-READINESS.md) | Verification matrix, tested vs untested cases, and performance measurements |
| [CHANGELOG.md](CHANGELOG.md) | Structured release history for Kinora |

---

## Contributing

Kinora is open source and welcomes contributions of all sizes: bug reports, documentation fixes, platform packaging improvements, UI and accessibility fixes, and new features.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the fork-and-PR workflow, local setup (`make setup`), and required checks (`npm run guard`, `npm run typecheck`, `npm test`, `npm run test:rust`).
2. Review [AGENTS.md](AGENTS.md) to understand the React/Rust architecture boundaries and security invariants before modifying native networking, IPC, or storage code.
3. Browse open [Issues](https://github.com/millsydotdev/KinoraTV/issues) or open a feature request before starting large changes so we can align on design.
4. Follow our [Code of Conduct](CODE_OF_CONDUCT.md) in all issues, pull requests, and reviews.

- **Support &amp; Bug Reports:** Check [docs/SUPPORT.md](docs/SUPPORT.md) and always scrub private URLs, tokens, or credentials before sharing logs.
- **Security Vulnerabilities:** Report privately via [SECURITY.md](SECURITY.md) (never open public issues for security bugs).

## License

Created by [millsydotdev](https://github.com/millsydotdev) and maintained with Kinora contributors at [github.com/millsydotdev/KinoraTV](https://github.com/millsydotdev/KinoraTV).

Kinora is open-source software licensed under the **MIT License** ([LICENSE](LICENSE)). You may use, copy, modify, merge, publish, distribute, sublicense, and sell copies of the software in accordance with the MIT License terms. For third-party dependency licences, contribution licensing, and trademark notes, see [docs/legal/kinora-licensing-and-ip-protection.md](docs/legal/kinora-licensing-and-ip-protection.md) and [public/THIRD-PARTY-NOTICES.txt](public/THIRD-PARTY-NOTICES.txt).

Kinora ships with no built-in TV providers, playlists, or third-party channel catalogues.
