> Internal release-preparation source material only. This unapproved draft was replaced on `v0.6.2` by the public README presentation from `origin/main`. Its feature claims and screenshots have not been independently reviewed. It incorrectly describes Kinora as MIT-licensed; do not publish or reuse that claim. Check each item against the current application, release artifacts, and licence, then obtain independent review and owner approval before integrating anything into the public README.

<div align="center">

<img src="src-tauri/icons/256x256.png" alt="Kinora application icon" width="84" height="84" />

# Kinora

**Live TV, films, music, and personal media in one local-first app.**

[![Latest Release](https://img.shields.io/github/v/release/millsydotdev/KinoraTV?style=flat-square&color=e50d24&label=release)](https://github.com/millsydotdev/KinoraTV/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/millsydotdev/KinoraTV/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white)](https://github.com/millsydotdev/KinoraTV/actions/workflows/ci.yml)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS-1b2332?style=flat-square)](#installation)

<br />

[Download](https://github.com/millsydotdev/KinoraTV/releases/latest) · [Apps & Downloads](#apps--downloads) · [Features](#features) · [Screenshots](#screenshots) · [Install](#installation) · [Documentation](#documentation)

<br />

<a href="docs/images/kinora-home.png">
  <img src="docs/images/kinora-home.png" alt="Kinora desktop Home screen showing live broadcast hero, active channels, and navigation sidebar" width="100%" />
</a>

<sub>Kinora desktop preview. Catalogue, channels, and programme listings are demonstration data.</sub>

</div>

---

## About Kinora

Kinora brings live television, programme guides, films, series, audio, books, and personal libraries together in a native desktop app. Connect your own playlists, providers, media servers, and folders, then browse and play everything from one place.

> [!IMPORTANT]
> **Bring your own media:** Kinora does not host, bundle, or sell television channels, films, or streams. You supply the playlists, guides, servers, or local folders you are authorised to access.

## Apps & Downloads

| Desktop | KinoraTV for Android | Kinora Remote for Android |
| --- | --- | --- |
| Signed Linux, Windows, and macOS packages are on [Releases](https://github.com/millsydotdev/KinoraTV/releases/latest). | CI builds a universal debug APK. Signed APK/AAB release builds are wired into the release workflow. | A separate phone controller with QR pairing and certificate-pinned HTTPS. CI builds a debug APK; signed APK/AAB release builds are wired into the release workflow. |
| **Available now** | [Download CI APK](https://github.com/millsydotdev/KinoraTV/actions/workflows/ci.yml) · [Android status](docs/ANDROID-APPS-PLAN.md) | [Download CI APK](https://github.com/millsydotdev/KinoraTV/actions/workflows/ci.yml) · [Remote guide](apps/kinora-remote/README.md) |

The latest published release is desktop-only. Android build artifacts are attached to
successful GitHub Actions runs for a limited time; signed Android packages will appear
on Releases when the release workflow publishes them. Kinora Remote controls a paired
Kinora server and is separate from the full KinoraTV app.

## Features

### Available

- **Live TV and programme guide - Complete:** M3U playlists, XMLTV guides, Xtream Codes, Stalker/MAG, user-supplied indexes, channel browsing, guide matching, catch-up, bouquets, and DVR rules.
- **Movies and series - Complete:** Browse and play media from Xtream providers, Jellyfin, Emby, Plex, and local libraries, with watch progress and per-profile data.
- **Guarded playback - Complete:** HLS, MPEG-DASH, direct media, and MPEG-TS playback through the Rust network boundary, with stream telemetry, audio and subtitle selection, and a persistent player dock.
- **Audio, podcasts, and books - Complete:** Internet radio, RSS/Atom podcasts, OPDS catalogues, and an EPUB, Markdown, HTML, text, and PDF reader.
- **TV mode and remote control - Complete:** Keyboard, D-pad, and gamepad navigation, plus phone or tablet pairing over the local network.
- **Headless server, backups, and updates - Complete:** Run `kinora-server` on Linux or Docker, create encrypted backups, and verify signed desktop updates.

### Coming Soon

Planned work, with no promised release dates:

- **Apple AirPlay:** Discovery and receiver streaming are planned for a future release.
- **Full KinoraTV Android feature parity:** Android builds exist, but some mobile workflows and device acceptance are still in progress. See the [Android apps plan](docs/ANDROID-APPS-PLAN.md).

### Not Available Yet

- **DRM playback:** DRM-protected streams are not supported.
- **Private LAN tuners and proxy-only networks:** The guarded public fetch path blocks private network destinations and disables proxies.

### Still Being Verified

- KinoraTV and Kinora Remote acceptance on physical Android devices and TVs.
- fMP4/CMAF, HEVC, sliding-window live streams, and alternate audio or subtitle tracks across supported platforms.
- Installation and playback on a broad range of Linux distributions, Windows PCs, and Macs.

See [release readiness](docs/RELEASE-READINESS.md) for verification details.

## Screenshots

Two screens at a glance. Open an image for its full-resolution view.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/live-tv-guide.png"><img src="docs/images/screenshots/live-tv-guide.png" alt="Virtualised Live TV Guide (EPG) showing live channels and programme grid" width="100%" /></a>
      <br />
      <strong>Live TV Guide</strong>: Schedule grid, time controls, and channel filters.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/movies.png"><img src="docs/images/screenshots/movies.png" alt="Movies screen with featured hero and 2:3 theatrical poster cards" width="100%" /></a>
      <br />
      <strong>Movies</strong>: Featured titles, poster browsing, and genre collections.
    </td>
  </tr>
</table>

<details>
<summary><strong>Explore 10 more screens</strong> (Channels, Movies, Series, Discover, Library, Audio, Settings, Sources, TV mode)</summary>

<br />

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/movie-detail.png"><img src="docs/images/screenshots/movie-detail.png" alt="Movie detail page with poster, synopsis, and technical specifications" width="100%" /></a>
      <br />
      <strong>Movie Detail</strong>: Synopsis, cast, playback actions, and watchlist.
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/screenshots/tv-mode-home.png"><img src="docs/images/screenshots/tv-mode-home.png" alt="TV mode Home screen with remote navigation legend" width="100%" /></a>
      <br />
      <strong>TV Mode</strong>: Large-screen layout with D-pad and gamepad focus.
    </td>
  </tr>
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

## Installation

### Desktop Packages

Download signed installers from [GitHub Releases](https://github.com/millsydotdev/KinoraTV/releases/latest). Published desktop releases include checksums, Minisign signatures, a CycloneDX SBOM, and the updater manifest.

- **Linux x86_64:** `.rpm`, `.deb`, or `.AppImage`. Requires WebKitGTK 4.1, GTK 3, and OpenSSL.
- **Windows x64:** `.exe` or `.msi`. Requires Windows 10 (1809+) or Windows 11 with WebView2.
- **macOS:** `.dmg` or `.app.tar.gz` for Apple Silicon and Intel, macOS Catalina 10.15 or later.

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

### Android Apps

KinoraTV and Kinora Remote have separate Android builds and package identities.
The [Android apps plan](docs/ANDROID-APPS-PLAN.md) records device verification and
feature gaps. For the controller's pairing model and local build steps, see the
[Kinora Remote guide](apps/kinora-remote/README.md).

### Headless Kinora Server (Optional)

Run the zero-GUI `kinora-server` binary on a Linux host, NAS, Raspberry Pi, or Docker container for shared sources and local media Range streaming (full guide: [docs/SERVER-DEPLOYMENT.md](docs/SERVER-DEPLOYMENT.md)):

```bash
docker compose up -d --build server
```

### First Steps

1. Add a playlist, guide, provider, or media server from **Sources**.
2. Add local media folders in **Settings > Local Media Libraries**.
3. Toggle TV mode from the header or with `Ctrl+Shift+T` (`Cmd+Shift+T` on macOS).
4. Pair a phone remote from **Settings > Shortcuts & Remote**.
5. Export an encrypted backup from **Settings > Advanced > Backup & Migration**.

For playback headers, EPG matching, and storage recovery, see [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Privacy and Security

- **Your sources stay yours:** Kinora does not host or bundle channels, films, or streams.
- **Protected connections:** Playlist, guide, artwork, and stream requests pass through the guarded Rust network layer.
- **Private playback:** Upstream stream addresses stay out of the webview and are represented by short-lived local handles.
- **Local storage:** Source addresses are encrypted at rest. Kinora does not use an OS keychain for this data.

<details>
<summary>How the security boundary works</summary>

<br />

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
> Sources and guides are stored atomically with owner-only file permissions. Playlist and guide addresses use AES-GCM encryption with a per-installation derived key. This does not protect against software running as the same user. See [privacy details](docs/PRIVACY.md).

</details>
## Development

<details>
<summary>Build Kinora from source</summary>

<br />

**Prerequisites:** Node.js `22+`, npm `10+`, and Rust `1.90+` with `clippy` and `rustfmt`.

<details>
<summary>Platform build dependencies (Fedora, Ubuntu/Debian, macOS, Windows)</summary>

- **Fedora:** `sudo dnf install webkit2gtk4.1-devel openssl-devel curl file libayatana-appindicator-gtk3-devel librsvg2-devel gtk3-devel libsoup3-devel javascriptcoregtk4.1-devel patchelf rpm-build cmake pkgconf-pkg-config pulseaudio-libs-devel`
- **Ubuntu / Debian:** `sudo apt-get install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev patchelf rpm build-essential curl cmake pkg-config libpulse-dev`
- **macOS / Windows:** Follow [Tauri 2 Prerequisites](https://v2.tauri.app/start/prerequisites/)

</details>

```bash
npm install
npm run doctor
npm run tauri:dev
npm run guard
npm run typecheck && npm test && npm run test:rust
npm run tauri:build
```

</details>

## Documentation

| Start here | Build and operate | Details |
| --- | --- | --- |
| [Install Kinora](docs/INSTALL.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Support](docs/SUPPORT.md) | [Development setup](DEVELOPMENT.md) · [Contributor guide](CONTRIBUTING.md) · [Architecture](AGENTS.md) | [Privacy](docs/PRIVACY.md) · [Codecs](docs/CODECS.md) · [Media compatibility](docs/SOURCE_MEDIA_ARTWORK_COMPATIBILITY.md) |
| [Android apps](docs/ANDROID-APPS-PLAN.md) · [Kinora Remote](apps/kinora-remote/README.md) · [Server deployment](docs/SERVER-DEPLOYMENT.md) | [Docker](DOCKER.md) · [DevOps](DEVOPS.md) · [Staging](STAGING.md) | [Release readiness](docs/RELEASE-READINESS.md) · [Release notes](docs/release/release-notes-v0.6.2.md) · [Changelog](CHANGELOG.md) |

## Contributing

Kinora welcomes bug reports, documentation, accessibility fixes, and code contributions. Start with [CONTRIBUTING.md](CONTRIBUTING.md), check [open issues](https://github.com/millsydotdev/KinoraTV/issues), and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

For help, see [support](docs/SUPPORT.md). Report security issues privately using [SECURITY.md](SECURITY.md).

## License

Created by [millsydotdev](https://github.com/millsydotdev). Kinora is open source under the [MIT License](LICENSE). Third-party notices are in [public/THIRD-PARTY-NOTICES.txt](public/THIRD-PARTY-NOTICES.txt); trademark notes are in [licensing and IP](docs/legal/kinora-licensing-and-ip-protection.md).
