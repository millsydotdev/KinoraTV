# Android Apps Plan

## Goal

Ship two separately installed Android apps:

1. **KinoraTV**: the full media app, adapted for touch, Android storage, and Android playback.
2. **Kinora Remote**: a focused controller for a paired Kinora server, with certificate pinning performed by native Android networking before it sends a PIN, token, or command.

Keep the existing desktop app and release identity intact while the Android apps are built and verified. The current Android package identifier for KinoraTV remains `io.github.millsydotdev.kinora`; use `io.github.millsydotdev.kinora.remote` for the separate controller unless the owner changes it.

## Repository findings

- The project already uses Tauri 2 and has a mobile entry-point attribute on its current `run` function. Tauri generated the KinoraTV Android project, and CI builds an all-ABI debug APK. All four Android Rust targets are installed locally.
- The `desktop` Cargo feature is enabled by default and gates the Tauri shell and its full command handler. The entry point is annotated with `#[cfg_attr(mobile, tauri::mobile_entry_point)]`; an Android APK compiles with the current feature selection, but the device-only command behavior is not audited. The shared setup initializes local media, downloads, DVR, updater, and remote-server state together, so Kinora Remote needs a separate, smaller command surface rather than reusing the full TV app's IPC.
- The frontend has one large React application and routes native calls through `src/lib/native.ts`. Several features are desktop-specific and currently return `null` outside the Tauri desktop shell; they need an explicit mobile implementation or a clear unsupported state before claiming feature parity.
- The LAN host generates a persistent, self-signed certificate. Desktop clients already validate its certificate fingerprint. Browser JavaScript cannot access the TLS certificate, so the PWA cannot enforce an equivalent pin.
- The per-user Android toolchain is installed under `~/Android/Sdk`, with Temurin JDK 17 under `~/.local/share/jdk/temurin-17`; `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `NDK_HOME`, `JAVA_HOME`, and `PATH` are configured in `~/.zprofile`. All four Android Rust targets are installed. Android SDK package licenses were accepted after the owner authorized it.
- Tauri generated `src-tauri/gen/android/` for `io.github.millsydotdev.kinora`. The first `aarch64-linux-android` debug APK build succeeded at `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. The native cross-compile required vendored OpenSSL on Android; the desktop Linux build continues to use system OpenSSL.
- A separate native Kotlin app exists at `apps/kinora-remote/` with package ID `io.github.millsydotdev.kinora.remote`. It supports explicit fingerprint comparison, pinned HTTPS pairing, d-pad/select/back/play-pause commands, pin checks on every connection, and an AES-GCM token encrypted by Android Keystore. It restores the paired session after restart. The pairing screen supports manual entry and scans the desktop pairing QR code. CI builds and uploads debug APKs for both apps; the Remote job also runs JVM unit tests. The release workflow is configured to build, sign, and verify APK/AAB packages for both apps when signing secrets are available.
- Both debug APKs have launched on an API 36 emulator without a crash. QR pairing, pairing to a real TV, physical-device lifecycle, and playback still need acceptance runs.

## KinoraTV Android capability status

This matrix records evidence, not desktop parity. A successful APK build proves the package compiles; it does not prove a feature works on-device.

| Area | Current evidence | Status |
|---|---|---|
| Package build and identity | CI builds an all-ABI debug APK and checks package ID | Verified in CI |
| Launch | The current debug APK installed and opened on an isolated API 36 x86_64 emulator; setup, sample Home, and the navigation drawer rendered without an app crash. | Smoke-tested; playback and lifecycle remain untested. |
| Screens, touch, Back, and accessibility | Android uses the same React routes and responsive styles. The [Android activity](../src-tauri/gen/android/app/src/main/java/io/github/millsydotdev/kinora/MainActivity.kt) enables edge-to-edge. | Check onboarding, navigation, overlays, gesture Back, TV remote focus, and accessibility on-device. |
| Live TV, movies, series, and audio playback | `native.ts` uses `http://kstream.localhost` when the app origin is `http://tauri.localhost`; Rust allows that exact Android app origin, and CSP allows the local media host. | The Android URL, CORS, and CSP code paths are present. A debug APK build does not verify protocol playback; tune, seek, tracks, audio focus, and background recovery still need emulator or device runs. |
| Local media | The [folder selection command](../src-tauri/src/lib.rs) opens a system picker on Linux and macOS only. Android falls through without opening a picker. | Add Android folder access with persisted permission, then check scan, playback, and restart. |
| Downloads and recordings | Rust initializes these engines under the app data directory and schedules DVR work inside the app process. | Check storage, pause and resume, and behavior when Android suspends or kills the app. |
| Reminders and notifications | [Programme reminders](../src/components/PageHeader.tsx) run from the React page. [Notifications](../src/components/Notifications.tsx) use the browser API when available. | Android system notifications and reminders while the app is closed lack an implementation. |
| Credentials and LAN server | Android shares the Rust vault and LAN server setup. | Check credential restore, server pairing, and foreground and background behavior on-device. |
| App updates | The desktop [updater platform map](../src-tauri/src/updater.rs) covers Linux, macOS, and Windows; Android has separate distribution lanes. | Follow the [Android signing continuity gate](release/android-signing-continuity.md). Direct and store-delivered update acceptance, including installed-signing identity and state persistence, remains open. |
| Kinora Remote QR scan and pinned pairing | Code is implemented on `v0.6.2`; no real-device / real-TV handshake evidence | Not verified |

Use these findings to scope the first KinoraTV slice. A full screen and command inventory and device acceptance remain pending. Do not claim full Android feature parity until each shipped feature has device evidence.

## App boundaries

### KinoraTV

- Keep React as the presentation layer and Rust as the source, playback, persistence, and security boundary.
- Add an Android Tauri target and mobile-specific configuration, permissions, capabilities, icons, storage rules, and platform code.
- Audit every existing command for Android support before enabling it. Define feature parity by screen and command, including local files, remote servers, playback, secure credentials, notifications, downloads, and updater behavior.
- Adapt the existing responsive UI for touch, Android back navigation, safe areas, and lifecycle interruptions. Do not claim desktop feature parity until each mobile acceptance test passes.

### Kinora Remote

- Use a distinct application identifier, app data directory, permission set, and release channel. Configure signing to match the chosen distribution channel.
- Keep only discovery, pairing, pinned HTTPS requests, playback controls, browsing, and remote stream proxy commands in its native IPC surface.
- Implement dynamic per-server certificate pinning in native Android networking. The TV certificate is generated per installation, so a static Android Network Security Config pin cannot identify every TV. The remote app must first obtain and confirm a fingerprint through a trusted pairing QR or a deliberate manual comparison, persist that pin, and reject changed certificates before sending credentials. Re-pairing must require an explicit confirmation and remove the old pin.
- Store pairing tokens in Android Keystore-backed storage. Never pass the token to the WebView or include it in URLs, logs, or analytics.
- Keep the browser remote as a separate fallback with its documented browser TLS trust requirements. It must not be described as app-enforced pinning.

## Delivery sequence

1. **KinoraTV Android capability audit**: inventory desktop-only commands and frontend dependencies, then define the first Android slice before enabling feature parity claims.
2. **KinoraTV Android vertical slice**: launch, onboarding, settings, library, a local media source, playback, persistence, and lifecycle recovery on an emulator and physical device. Add the full-app Android target only after this slice builds and passes.
3. **Kinora Remote vertical slice**: verify QR scanning and displayed pairing identity; pair over pinned TLS and control playback. Test correct, mismatched, rotated, and revoked pins on a device before adding the remaining remote screens.
4. **Full-app parity and release**: work through the screen and command matrix, accessibility, Android storage, background behavior, signing, app updates, and CI. Build signed artifacts only at the approved release step.

## Acceptance gates

- Each app builds with a unique package ID and cannot overwrite the other app's data or Android permissions.
- Kinora Remote sends no pairing PIN or bearer token until native certificate verification succeeds. Tests cover valid pin, wrong pin, certificate change, explicit re-pair, revoked device, and request failure.
- KinoraTV has a documented feature matrix with passing Android tests for each shipped feature. Unsupported desktop-only features are not shown as working controls.
- Android security, dependency, privacy, accessibility, and release checks pass independently for both app artifacts.

## Owner decisions still needed

- Confirm app icons, minimum Android version, and whether both apps will be distributed through Google Play or another channel.
- Approve signing and store publication separately from local implementation and test builds.
- Before first direct distribution or store enrollment, establish the delivered signing identity, version-code track and updater owner for both apps; default to same-channel updates. Only promise cross-channel migration after the owner chooses it and the exact installed signing/lineage, store eligibility and upgrade state evidence pass. See [Android distribution and signing continuity](release/android-signing-continuity.md).
