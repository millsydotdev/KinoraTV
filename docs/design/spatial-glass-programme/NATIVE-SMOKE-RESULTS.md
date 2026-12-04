# Native smoke results

Run on 2026-12-04 using the Linux Tauri 2 / WebKitGTK debug app with `loopback-fixtures`, Chromium Vite dev frontend and deterministic local fixtures. Profile data, cache and config were isolated under `/tmp/kinora-stage00b-smoke/env-00B/`.

| Phase | Result | Coverage |
|---|---:|---|
| fresh | 15/15 | First run, keyboard event, theme, URL refusal, playlist import, fictional-data boundary, CSP |
| playback | 18/18 | HLS, AES-128, DRM refusal, MP4, buffering/recovery, slow stream, history and privacy |
| formats | 18/18 | fMP4/CMAF, HEVC system report, renditions, audio/subtitles, live window, discontinuity, MP4/MPEG-TS, docked player |
| recovery | 6/6 | Buffering state, automatic recovery, channel switch and cleanup |

Total: 57 checks passed. Full-screen entry reported false in this environment but clean exit passed. No screenshot capture or visual parity measurement was part of these smoke phases. No Android emulator/companion runtime check was run.

## Android build validation

- Kinora Remote: `./gradlew --no-daemon testDebugUnitTest assembleDebug` succeeded. Gradle reported the unit-test task up to date; the Android debug APK assembled.
- KinoraTV: `npm exec tauri -- android build --debug --apk --ci` succeeded for arm64-v8a, armeabi-v7a, x86 and x86_64 and produced `app-universal-debug.apk`.
- The installed `aapt` 36.0.0 confirmed package `io.github.millsydotdev.kinora`, version code 6002, version name 0.6.2.
- `adb devices` listed no emulator or connected device. Runtime companion pairing, touch behavior and Android screenshots were not verified.
