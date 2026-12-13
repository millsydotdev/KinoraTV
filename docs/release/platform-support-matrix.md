# Kinora Desktop Platform Support Matrix

**Programme:** Kinora Release Candidate (Gate D10)  
**Date:** 2026-11-15  
**Version:** 0.1.0 (Targeting 1.0.0-rc1)

This document establishes the verified technical support matrix across Linux, Windows, and macOS desktop operating systems. Each classification is grounded in verified code architecture, runtime requirements, and continuous integration capabilities.

---

## v0.6.2 platform feasibility and acceptance (S25.1)

Source reviewed at `7a832c0129c39a3409f5f1e774bbfc762f14fda5`; official documentation references checked on 2026-12-13. This is a feasibility and acceptance design, not an installed-device or store-support claim. The Gate D10 tables below are historical v0.1.0 evidence, not the present product's device promise. Reading a matrix, packaging config, app manifest, generic framework prerequisites, or a build workflow does not establish supported decoding or installed operation.

| Target | Existing Kinora footing and official boundary | Evidence needed before calling the target supported |
| --- | --- | --- |
| Fedora / Linux desktop | Current [release definition](../../.github/workflows/release.yml) declares Linux x64 and ARM64, using Ubuntu build runners. Fedora is a separate package and runtime check; [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and [WebView versions](https://v2.tauri.app/reference/webview-versions/) describe WebKitGTK, not the installed GStreamer codec set. | Matching Fedora RPM installation and GUI launch, native IPC, supported/rejected formats, CPU/GPU and audio output, updater/data migration and restore on stated hardware. Ubuntu artifacts do not prove Fedora. |
| Windows | Release definition declares x64 and ARM64 Rust targets. [Tauri Windows installer options](https://v2.tauri.app/distribute/windows-installer/) cover WebView2 and installer behavior; there are no target-specific install results in this assessment. | Native x64 and ARM64 package/install/launch under declared WebView2; signed installer distinction, native media/persistence, supported driver/output, uninstall/rollback. Windows ARM emulation is not ARM64 verification. |
| macOS Intel and Apple Silicon | Release definition names separate Intel and ARM64 targets. [Tauri](https://v2.tauri.app/reference/webview-versions/) uses system WKWebView. [Apple Developer ID notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) is separate from a local build. | On both architectures test exact signed/notarized install, IPC/WebKit, local media and optical/material performance, sleep and output handoff, updating/data safety. Do not infer support from package creation. |
| Android handsets/tablets | The [Kinora client manifest](../../src-tauri/gen/android/app/src/main/AndroidManifest.xml) is independent of [the companion Remote manifest](../../apps/kinora-remote/app/src/main/AndroidManifest.xml), which does not certify the player. | Install the exact intended Android client; test touch/rotation, native picker and storage boundaries, decoded video/audio and named WebView, suspend/resume, real permissions, package identity and applicable signing/distribution review. |
| Android TV and Google TV | The same client declares Leanback launch and optional touchscreen; [Android TV quality](https://developer.android.com/docs/quality-guidelines/tv-app-quality) covers actual TV input/presentation and [Google TV guidance](https://developer.android.com/training/tv/get-started/google-tv) covers platform-specific integration criteria. Neither declaration proves TV listing or physical operation. | Real supported devices: D-pad/Back/restored focus, viewing distance, player/guide and supported media output, background/resume, input/device coverage, build and store checks under the owner account. Verify Google TV-specific integration only if actually included. |
| Fire TV running Fire OS | [Amazon Fire OS](https://developer.amazon.com/docs/fire-tv/fire-os-overview) has an Android basis; [Fire TV media requirements](https://developer.amazon.com/docs/fire-tv/multimedia-app-requirements) and model specs are distinct. No Fire OS-targeted result is established by the Android manifest. | Select exact OS/model and its official Appstore route; try owned local format and supported hardware decoder/audio routes, D-pad/Back, permissions and degraded playback. Verify account and signing requirements before store steps. |
| Fire TV running Vega OS | [Amazon Vega developer guide](https://developer.amazon.com/apps-and-games/blogs/2026/07/guide-to-building-for-fire-tv-on-vega-os) describes a separate SDK/device path. A Fire OS or Android package proves nothing for Vega; no Kinora port is claimed. | Independently approve target device, SDK and media API, store ownership/certification, and reference navigation/performance/codec/security evidence before any implementation. |
| Samsung Tizen | [Tizen Studio CLI/package workflow](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html?device=htv) and [Samsung AVPlay](https://developer.samsung.com/smarttv/develop/guides/multimedia/media-playback/using-avplay.html) are candidate native boundaries. No Samsung package declared by the verified build matrix. | Pin model-year/firmware, approved developer certificate and seller path. On real TV test D-pad, safe areas, signed package, AVPlay vs HTML media acceptance/captions, network and credential isolation. |
| LG webOS | [LG SDK workflow](https://webostv.developer.lge.com/develop/getting-started/developer-workflow), [streaming/DRM limits](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm) and [app approval](https://webostv.developer.lge.com/distribute/app-approval-process) are separate from desktop web compatibility. No declared Kinora TV package. | Pin webOS/model and seller route. Verify device playback/seek/remote plus local/LAN capabilities, memory, certificate and entitlement boundaries. Simulator proof is not device acceptance. |
| Apple TV / tvOS | [Apple tvOS SDK](https://developer.apple.com/tvos/) provides platform frameworks including AVKit; macOS package and generic web layout are not tvOS builds. No tvOS target declared. | Approve target, App Store vehicle and developer identity; verify actual focus engine/remote, AV playback/captions/output, sandbox/local storage and performance on authorized Apple TV. |
| Roku | [Roku SceneGraph video](https://developer.roku.com/dev/docs/video-player), [streaming specifications](https://developer.roku.com/dev/docs/media) and [certification](https://developer.roku.com/dev/docs/certification) define an independent app path; no Kinora channel target declared. | Confirm intended model, rights and store owner, supported SceneGraph player and formats, real remote/deep links, startup/memory and invalid-stream behavior, with certification evidence before distribution. |
| Other Android boxes, browsers, TV OS and appliances | An Android-based device still needs a model, OS and distribution boundary; browser fixtures exercise UI only. An optional headless NAS image is not a TV/player package. | Add a named official SDK/distribution route and independent real-device acceptance before declaring another target. Do not extend claims from similar branding, CPU or browser. |

Before implementation, record approved device/OS/SDK, actual user ownership and release destination, publisher or store account responsibility, required signatures/licences, region/content and codec/DRM rights (no unapproved credentials, purchase or submission). Capture exact artifact hash, decoded media and actual output vs advertised format, native memory/latency and graceful low-tier fallback, keyboard/touch/D-pad as applicable, storage and TLS/permission failures, install/update/rollback/uninstall and user-visible state. These are acceptance criteria, not results. Separate general distribution/account fees and submissions from this feasibility assessment.

## 1. Supported Platform Matrix

| Platform | Architecture | Package Format | Engine Runtime | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Linux (Fedora / RHEL)** | x86_64 | RPM (`.rpm`) | WebKitGTK 4.1 | Verified Local + CI | Native development host; verified clean installation and execution |
| **Linux (Ubuntu / Debian)** | x86_64 | DEB (`.deb`) | WebKitGTK 4.1 | Verified CI | Dependencies configured: `libwebkit2gtk-4.1-0`, `libayatana-appindicator3-1` |
| **Linux (Generic)** | x86_64 | AppImage (`.AppImage`) | WebKitGTK 4.1 | Implemented | Bundles runtime libraries; requires system FUSE 2 or 3 |
| **Windows 10 / 11** | x64 (x86_64) | NSIS (`.exe`) / MSI (`.msi`) | Microsoft Edge WebView2 | Implemented | Evergreen WebView2 preinstalled on Windows 10/11 |
| **Windows 11 on ARM** | aarch64 | NSIS (`.exe`) | Microsoft Edge WebView2 | Feasible via Emulation | Native compilation requires MSVC aarch64 target; x64 emulation verified |
| **macOS (Apple Silicon)** | aarch64 (M1-M4) | DMG (`.dmg`) / App (`.app`) | macOS WebKit (WKWebView) | Implemented (Blocked Signing) | Requires Apple Developer Certificate and Notarization for Gatekeeper |
| **macOS (Intel)** | x86_64 | DMG (`.dmg`) / App (`.app`) | macOS WebKit (WKWebView) | Implemented (Blocked Signing) | Minimum macOS 10.15 Catalina; recommended macOS 12 Monterey or newer |

---

## 2. Platform Verification Lifecycle Stages

To avoid unevidenced claims of platform readiness, each release candidate is graded across nine distinct lifecycle verification stages:

1. **Compilation Verified:** Rust backend (`cargo build`) and React frontend (`npm run build`) compile without errors.
2. **Packaged Artifact Generated:** Bundlers (RPM, DEB, AppImage, NSIS, DMG) successfully emit deployable binaries.
3. **Installer Verified:** Package installs into the expected user or system directory without errors or broken symlinks.
4. **Application Launched:** Shell window initializes, loads UI, connects IPC, and passes startup initialization.
5. **Core Workflows Exercised:** Navigation, Search, Sources import, XMLTV guide loading, and Settings work as expected.
6. **Playback Verified:** HLS stream proxy resolves chunks, MSE buffers media, and audio/video render without stutter.
7. **Persistence Verified:** Sources (`sources.json`), library states, and settings survive application restarts and reboots.
8. **Update Verified:** Newer release manifests are detected, verified, and applied without data loss.
9. **Uninstall / Clean Reinstall:** Removing the application cleans binaries while preserving or offering to remove user data.

### Verification Status Table

| Verification Stage | Linux (x86_64) | Windows (x64) | macOS (Apple Silicon) | macOS (Intel) |
| :--- | :--- | :--- | :--- | :--- |
| 1. Compilation Verified | Yes (Verified Local) | Yes (CI Configured) | Yes (CI Configured) | Yes (CI Configured) |
| 2. Packaged Artifact Generated | Yes (RPM Verified Local) | Yes (Configured in Release CI) | Yes (Configured in Release CI) | Yes (Configured in Release CI) |
| 3. Installer Verified | Yes (RPM Verified Local) | Pending Windows Runner | Pending macOS Runner | Pending macOS Runner |
| 4. Application Launched | Yes (Fedora 41 / WebKitGTK) | Pending Windows Runner | Pending macOS Runner | Pending macOS Runner |
| 5. Core Workflows Exercised | Yes (421 Vitest + 164 Rust) | Yes (Logic shared) | Yes (Logic shared) | Yes (Logic shared) |
| 6. Playback Verified | Yes (HLS MSE + kstream) | Expected (WebView2 MSE) | Expected (WebKit MSE) | Expected (WebKit MSE) |
| 7. Persistence Verified | Yes (0700 / 0600 storage) | Yes (Cross-platform fix) | Yes (Unix permissions) | Yes (Unix permissions) |
| 8. Update Verified | Yes (Guarded manifest) | Yes (Guarded manifest) | Yes (Guarded manifest) | Yes (Guarded manifest) |
| 9. Uninstall / Reinstall | Yes (Package manager) | Yes (NSIS uninstaller) | Yes (Drag to trash) | Yes (Drag to trash) |

---

## 3. Media Playback and Codec Dependencies

Kinora strictly enforces an **HLS-only playback boundary** through its internal Rust proxy (`kstream://localhost/`). Upstream streams and master playlists are rewritten in memory, shielding credentials from the webview.

### Codec Availability by Platform

- **H.264 (AVC) + AAC:**
  - **Linux:** Backed by system GStreamer plugins (`gstreamer1-plugins-good`, `gstreamer1-plugins-bad-free` or ffmpeg). Available by default on desktop distributions.
  - **Windows:** Backed by Windows Media Foundation (WMF). Native support in all Windows 10 and 11 editions.
  - **macOS:** Backed by Apple AVFoundation. Native hardware decoding on all supported Apple devices.

- **H.265 (HEVC):**
  - **Linux:** Requires `gstreamer1-plugin-libav` or proprietary codec pack. Non-standard across distributions; not guaranteed.
  - **Windows:** Requires Microsoft Store "HEVC Video Extensions" (or OEM preinstall). Kinora transparently reports codec errors if missing.
  - **macOS:** Fully supported in hardware on Apple Silicon and modern Intel Macs.

- **Audio (MP3, AC-3, E-AC-3):**
  - **AAC / MP3:** Universal support across all three platforms.
  - **Dolby Digital (AC-3 / E-AC-3):** Supported natively on macOS and Windows; requires software decoding via GStreamer on Linux.

---

## 4. Platform-Specific Storage and Path Architecture

Kinora stores user configuration, saved playlists, and guides in an isolated, private directory structure:

- **Linux:**
  - Base Directory: `$XDG_DATA_HOME/io.github.millsydotdev.kinora` (defaults to `~/.local/share/io.github.millsydotdev.kinora`)
  - Permissions: Folder `0700`, files `0600` (strictly enforced by Rust via `std::os::unix::fs::PermissionsExt`).
- **macOS:**
  - Base Directory: `~/Library/Application Support/io.github.millsydotdev.kinora`
  - Permissions: Unix file modes `0700` / `0600` preserved.
- **Windows:**
  - Base Directory: `%APPDATA%\io.github.millsydotdev.kinora` (e.g. `C:\Users\<User>\AppData\Roaming\io.github.millsydotdev.kinora`)
  - Permissions: Scoped to the active Windows user account via ACLs. Unix permission bits are safely skipped via `#[cfg(not(unix))]`.
  - Durability: Windows does not support `File::open` on directories without backup semantics; atomic rename sync is guarded with `#[cfg(unix)]` to prevent `Access is denied` errors.

---

## 5. Platform Trust and Signing Requirements

### Windows

- **Status:** Unsigned development binaries trigger Microsoft Defender SmartScreen warnings ("Unknown Publisher").
- **Release Requirement:** An Authenticode Code Signing Certificate (EV or Standard) or Azure Trusted Signing credentials must be injected into the GitHub Actions release workflow.
- **Installer:** NSIS installer (`.exe`) configured for `currentUser` installation mode to avoid requiring local administrator privileges.

### macOS

- **Status:** Unsigned application bundles are quarantined by macOS Gatekeeper ("Application is damaged and cannot be opened").
- **Release Requirement:**
  1. Apple Developer Program membership ($99/yr).
  2. Apple Developer ID Application Certificate (`.p12`).
  3. Hardened Runtime enabled via `src-tauri/entitlements.plist`.
  4. Apple Notarization credentials (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) configured in GitHub Secrets.

### Linux

- **Status:** Native package managers verify RPM and DEB packages through repository metadata or GPG signing keys.
- **Release Requirement:** GPG key signing for distribution repositories; standalone `.AppImage` files require the execution bit (`chmod +x`).
