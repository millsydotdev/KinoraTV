# Release readiness (Gate D8)

Tested on 2026-10-29 against `main` after D7 (`c1ecf4c`) plus the D8 fixes below. The native and
packaged results come from `scripts/native-smoke/` (see its README to rerun them).

**Recommendation: ready for limited hands-on user testing on Linux desktops like this one**, with the
known limits below stated to testers. Not ready for a general release: one machine and one OS were
tested, the RPM was not installed, and the Live TV guide is paged rather than virtualised.

## Environment

| | |
|---|---|
| OS | Fedora 44, kernel 7.2.11, Wayland |
| Machine | AMD Ryzen 7 5700X, 31 GB RAM |
| Web view | WebKitGTK 2.54.1 (Tauri 2.12.5, wry 0.57) |
| Codecs | GStreamer 1.28.8 with libav, openh264 and plugins-bad-freeworld: H.264 (`avdec_h264`, `openh264dec`), AAC (`avdec_aac`, `fdkaacdec`), `hlsdemux` present |
| Packaged app | `Kinora-0.1.0-1.x86_64.rpm`, unpacked with `rpm2cpio` (not installed), its `usr/bin/kinora` run |

Nothing here shows behaviour on other distributions, desktops, GPUs, GStreamer versions or codec
sets. A machine without H.264/AAC decoders shows a decode error (documented in `README.md`).

## How it was tested

- **Automated (A)**: Rust unit and local-server tests, Vitest (Node and happy-dom). Not evidence of
  native or packaged behaviour on their own.
- **Native dev (N)**: the debug app (`--features loopback-fixtures`, UI from Vite) driven through
  `tauri-driver`, against local fixtures served on 127.0.0.1. Every launch used its own
  `XDG_DATA_HOME`/`XDG_CACHE_HOME`/`XDG_CONFIG_HOME`. The owner's real Kinora data (313 files) hashed
  identical before and after. Offline runs used a network namespace with only loopback.
- **Packaged release (R)**: the binary unpacked from the RPM, with isolated data folders. It refuses
  127.0.0.1 (checked), so it imported files and used public test inputs.
- Build success is not counted as a test: every R tick below comes from launching that binary.

### Real-world inputs, and why their use was considered acceptable

- **Mux HLS test streams** (`test-streams.mux.dev`, Big Buck Bunny 480p and the adaptive master):
  a host Mux dedicates to test streams, used by hls.js (Kinora's player library) in its own tests;
  the film is Creative Commons (Blender Foundation). A reasonable basis, not a written licence.
- **Public XMLTV schedule fixture** (21 MB, free-to-air broadcast listings): read once per test run
  for parser performance and memory benchmarking; no stream was played from it.
- **Public Markdown playlist index** (Unlicense / public domain): only the index and playlist text
  were downloaded during D8 parser benchmarking; no third-party provider is hardcoded in Kinora, and
  no third-party stream was played.

## Status of every listed limitation and untested case

**A** automated, **N** native dev, **R** packaged release, **–** not tested.

### First run and core workflows

| Item | A | N | R | Notes |
|---|---|---|---|---|
| Fresh launch shows the demo catalogue | ✓ | ✓ | ✓ | |
| HTTP(S) playlist added | ✓ | ✓ | – | release refuses local fixtures; files used there |
| Local M3U file imported, and chosen again after a restart | ✓ | ✓ | ✓ | |
| Discovery browse, search, filters, paging | ✓ | ✓ | ✓ | live catalogue, 1,276 entries |
| Discovery refresh; cancel a read | ✓ | ✓ | – | |
| Discovery import of a large real playlist (English, 3,016 channels) | ✓ | ✓ | – | read 0.6 s, add 0.1 s |
| Duplicates: same address refused; catalogue entry marked Added, no second import | ✓ | ✓ | – | |
| Invalid address (credentials, private address); loopback refused in release | ✓ | ✓ | ✓ | |
| Malformed playlist; web page instead of a playlist | ✓ | ✓ | – | reasons shown |
| Sources, guides, hand matches persist across restart | ✓ | ✓ | ✓ | |
| Source and guide removal; caches deleted; library refs dropped | ✓ | ✓ | ✓ | |
| Live TV channel selection docks the player | ✓ | ✓ | – | |
| Playback, local HLS fixture | ✓ | ✓ | – | |
| Playback, public HLS test streams | – | – | ✓ | 480p media playlist and adaptive master |
| Pause, resume, mute, volume | ✓ | ✓ | ✓ | volume 30 % gives `video.volume` 0.30 |
| Full screen (real click) and leaving it | – | ✓ | ✓ | a scripted `click()` is not a user gesture; WebKit ignores it, as expected |
| Switching channels; leaving the player (Escape) | ✓ / – | ✓ | ✓ | |
| Favourites and history persist | ✓ | ✓ | – | release records history; persistence across a release restart not checked |
| Theme persists | – | ✓ | – | |
| Offline startup | ✓ | ✓ | ✓ | network namespace |
| Failed refreshes keep last good data | ✓ | ✓ | – | every playlist and guide; files byte-identical afterwards (release offline run had only file sources, which do not refresh) |

### HLS playback

| Item | A | N | R | Notes |
|---|---|---|---|---|
| Master and media playlists, MPEG-TS segments | ✓ | ✓ | ✓ | |
| AES-128 | ✓ | ✓ | – | key fetched once, through Rust |
| DRM (SAMPLE-AES) refused | ✓ | ✓ | – | |
| Non-HLS (MP4) refused | ✓ | ✓ | – | refused before any request |
| Missing segments end in an error with Retry | ✓ | ✓ | – | |
| Retry recovers once the segments exist | – | ✓ | – | |
| Slow requests (5 s each) still play | ✓ | ✓ | – | about 11 s |
| Switching away cancels a slow stream's requests | ✓ | ✓ | – | no request after the switch |
| No direct upstream requests, no Referer/Origin, no tokens in the page, no CSP violations | ✓ | ✓ | ✓ | 221 fixture requests: 181 from Kinora's Rust side, 40 harness probes, none with Referer/Origin |
| fMP4/CMAF, HEVC, live (sliding window), alternate audio, subtitles | – | – | – | not tested |

### Programme guide

| Item | A | N | R | Notes |
|---|---|---|---|---|
| 25-hour day (clocks back) | ✓ | ✓ | – | `TZ=America/New_York`, 1 Nov 2026: 50 ticks, 01:00 and 01:30 twice |
| 23-hour day (clocks forward) | ✓ | ✓ | – | faked clock (see below): `Europe/London`, 28 Mar 2027, 46 ticks, 00:30 then 02:00 |
| Programme across midnight | ✓ | ✓ | – | 23:00 to 01:00 shown with real times; next day starts at the left edge |
| Offset timestamps (+0100, −0500) | ✓ | ✓ | – | shown at the right local times |
| Gaps stay empty | ✓ | ✓ | – | |
| Large synthetic guide (136,000 programmes, 28 MB uncompressed) | ✓ | ✓ | ✓ | read + add: dev 7.2 s, release 4.0 s |
| Large real-world guide (21 MB, 284 channels, about 45,500 programmes) | – | ✓ | ✓ | dev 5.5 s, release 3.7 s; cache holds no logo or other addresses |
| Malformed (truncated) XML | ✓ | ✓ | – | "not well-formed XML (near byte …)" |
| Download over 64 MB; gzip bomb over 128 MB; over the programme cap; entity expansion | ✓ | ✓ | – | refused; no message names a token or path |
| Offline: cached listings kept and shown | ✓ | ✓ | ✓ | release: shown offline from cache |
| Hand matches survive restart and refresh | ✓ | ✓ | – | |
| Guide removal, playlist removal, match clean-up | ✓ | ✓ | ✓ | |
| Guide icons never fetched | ✓ | ✓ | – | no icon request in the fixture log |

### Discovery catalogue

| Item | A | N | R | Notes |
|---|---|---|---|---|
| Large Markdown index parsed | ✓ | ✓ | ✓ | 1,276 entries, 0 rejected, 1.7 ms |
| Reordered, missing and extra columns; CRLF; tabs; unknown sections | ✓ | – | – | **fixed in D8** (cells are read by content) |
| Unrecognisable format refused as a whole | ✓ | – | – | |
| Index failure never touches sources, guides, favourites, history, playback | ✓ | ✓ | ✓ | |
| Out-of-date copy: shown, refreshed online; offline says so, keeps the copy, retry fails safely | ✓ | ✓ | – | |
| User-supplied indexes | ✓ | ✓ | ✓ | Replaced hardcoded catalogue with universal user-supplied source indexes (`source_index.rs`) |
| Format resilience | – | – | – | if a user-supplied index changes beyond what the parser reads, Discovery says it cannot read it and keeps its cached copy; nothing else is affected |

### Persistence and recovery

| Item | A | N | R | Notes |
|---|---|---|---|---|
| Folder 0700, files 0600 | ✓ | ✓ | – | sources, catalogue and guide caches |
| Atomic writes | ✓ | – | – | |
| Damaged file set aside, not deleted | ✓ | ✓ | – | |
| Newer schema left untouched, nothing saved | ✓ | ✓ | – | file hash unchanged |
| Schema 1 to 2: no rewrite on load; backup on first save | ✓ | ✓ | – | backup byte-identical to the original |
| Startup with unreachable sources and guides | ✓ | ✓ | – | |
| Stale or overlapping async results dropped | ✓ | – | – | |

### 23-hour day

No IANA time zone springs forward between 28 October and 5 November 2026 (checked against every
zone), so the native test moved the app's clock instead: Fedora's signed `libfaketime` 0.9.12 package,
unpacked into the test folder without installing it, preloaded into the dev app with
`FAKETIME='@2027-03-26 12:00:00'` and `TZ=Europe/London`. The day picker showed 26 March to 1 April
2027, and Sunday 28 March had 46 half-hour ticks with 01:00 skipped. This is a faked clock, not a
real date, so it shows the guide's day arithmetic under a real time-zone rule, not how the app
behaves when the system clock actually changes while it runs.

## Large inputs and responsiveness

10,000 channels, 1,000 of them matched to a 136,000-programme guide; page clock
(`performance.now()`) until the result is on screen.

| Measure | Dev, before D8 | Dev, paging only | Dev, final | Release, final |
|---|---|---|---|---|
| Live TV guide, first render | 13.0 s | 0.70 s | 0.36 s | 0.31 s |
| …until programmes show | 7.8 s | 0.42 s | 0.14 s | 0.11 s |
| DOM elements | 183,650 | 5,934 | 5,934 | 6,111 |
| Vertical scroll, median / max per frame | 1,278 / 1,282 ms | 17 / 61 ms | 17 / 118 ms | 17 / 70 ms |
| Horizontal scroll, median / max per frame | 1,180 / 6,428 ms | 17 / 47 ms | 17 / 44 ms | 17 / 48 ms |
| Next day | 9.9 s | 0.83 s | 0.40 s | 0.36 s |
| Tune a channel | 17.8 s | 1.13 s | 0.23 s | 0.09 s |
| Channel down | – | 0.70 s | 0.18 s | 0.11 s |
| Show 100 more rows | – | 1.79 s | 0.45 s | 0.38 s |
| Channels view | 4.7 s | 0.12 s | 0.11 s | 0.09 s |
| Search across all channels | – | 0.05 s | 0.05 s | 0.05 s |
| Memory after browsing: Rust / largest web process | 334 / 512 MB | 346 / 1,121 MB | 352 / 887 MB | 270 / 737 MB |

Where the time went, measured with a temporary React Profiler (not committed): every Live TV render
cost about 215–320 ms in the dev build even with 100 rows, and the guide re-renders on every 15 s
clock tick. Nearly all of it was formatting times: `toLocaleTimeString` builds a new formatter on
each call, and one page formats about 3,000–4,000 times (benchmark: 4,400 calls, 315 ms; one cached
`Intl.DateTimeFormat`, 20 ms). With one formatter per format each render takes about 26–40 ms.

Remaining limits: each "Show more" adds rows, so a very long session drifts back towards the old
costs; the largest web content process reaches about 0.7–1.1 GB after heavy browsing of large
inputs. `content-visibility: auto` was tried and rejected (scrolling only improved to 0.33 s per
frame, and the web process grew to about 4 GB).

### v0.6.2 native profile sample (2026-12-01)

Captured on Fedora 44, Linux 7.2.14, AMD Ryzen 7 5700X, 31 GB RAM, using the native WebKitGTK debug
build and isolated `/tmp/kinora-smoke` app data. This is one local sample, not a release guarantee.

| Fixture and measure | Result |
|---|---:|
| 10,000 channels, no guide: vertical scroll median / p95 / max | 17 / 18 / 26 ms (121 frames / 2 s) |
| 10,000 channels and 136,000 programmes: playlist import | 4.0 s |
| Same: guide import | 7.5 s |
| Same: WebKit largest process at rest / after browsing | 889 / 958 MB |
| Same: guide first page / programmes visible | 919 / 87 ms |
| Same: vertical scroll median / p95 / max | 33 / 45 / 52 ms |
| Same: horizontal scroll median / p95 / max | 17 / 23 / 34 ms |
| Same: next day / channel cards / search / show more | 46 / 150 / 356 / 81 ms |
| Same: guide DOM after initial page | 28 rows, 182 programme cells, 1,789 elements |

Four no-guide scroll benchmark runs on the same Fedora/Ryzen 7 5700X machine each restored the
fixture from an isolated native store, verified exactly 10,000 loaded channels, and captured about
two seconds of frames:

| Run | Frames | Median | p95 | Max | FPS |
|---:|---:|---:|---:|---:|---:|
| 1 | 121 | 17 ms | 18 ms | 29 ms | 61 |
| 2 | 121 | 17 ms | 18 ms | 25 ms | 61 |
| 3 | 121 | 17 ms | 18 ms | 26 ms | 61 |
| 4 | 120 | 17 ms | 19 ms | 28 ms | 60 |

These repeated captures improve confidence in same-machine scroll timing but are not separate
hardware samples and do not establish cross-session or cross-device performance.

The channel-tuning sample did not complete within the harness's 60-second wait, so it is excluded.
A fresh 10-minute isolated native HLS playback soak completed under Xvfb, without an open desktop
window: playback remained active at 603 seconds, the fixture was not buffering behind, and no CSP
violations occurred. Peak RSS was 224.5 MiB for Kinora, 67.5 MiB for WebKitNetworkProcess, and
498.4 MiB for WebKitWebProcess. A second isolated soak completed at 604 seconds with playback active,
zero lag, and no CSP violations; peaks were 220.6 MiB, 67.5 MiB, and 538.4 MiB respectively. Its
final growth was 0.8 MiB, -3.6 MiB, and 32.7 MiB. A separate navigation, refresh, and playback profile
sampled WebKitWebProcess at a 950.7 MiB peak. The earlier desktop soak reported 212 MB, 65 MB, and
530 MB respectively. These are development-build runs, not a broad hardware endurance pass.

Owner-approved reference limits for the native scroll and playback soak harnesses are checked in at
`scripts/native-smoke/performance-budget.json`: vertical scroll p95 at or below 50 ms; during the
10-minute playback soak, `kinora` peak RSS at or below 300 MiB and growth at or below 100 MiB,
WebKitNetworkProcess at or below 100 MiB peak and 50 MiB growth, and WebKitWebProcess at or below
600 MiB peak and 100 MiB growth. Scroll limits have four same-machine captures; memory limits have
two 10-minute reference runs and include headroom over the measured peaks. These are Fedora/Ryzen
5700X development-build reference limits, not cross-device release guarantees. First-page latency,
programme visibility and browsing-memory limits remain measurements only.

The native scroll and soak harnesses accept the checked-in limits through
`KINORA_PERFORMANCE_BUDGET_FILE`; unknown or empty budgets fail closed. With no budget file, both
harnesses report measurements only. Two isolated full-duration soaks now provide repeatability
evidence on the same reference machine.

**D8 follow-up proposal (superseded in v0.6.2):** virtualise the Live TV guide and render only rows
and the time range in view. The current implementation uses virtualised rows; the original D8
targets below remain proposals until the new path is measured against them.

## Security and dependencies

Inspected in D8, with evidence:

- **Commands and capabilities**: D8 verified 15 commands; the sets declared in `build.rs`, registered in
  `lib.rs` and granted in `capabilities/default.json` are identical. Granted to the `main` window
  only; no other permission sets.
- **Plugins**: none (no `tauri-plugin-*` in Cargo or npm; `@vitejs/plugin-react` is a build tool).
- **CSP**: `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`,
  `font-src 'self'`, `connect-src ipc: http://ipc.localhost kstream://localhost`, `media-src blob:`,
  `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`. No remote hosts.
- **Network call sites**: the page has no `fetch`, XHR, WebSocket, EventSource or beacon calls of its
  own; all Rust HTTP goes through `fetch::guarded_client` (playlists, guides, catalogue, streams and
  channel logos). After D8, the owner approved M3U channel logos: the added `fetch_channel_logo`
  command caps each image at 256 KiB and 10 seconds, limits concurrent reads to four, and accepts
  only PNG, JPEG, GIF and WebP signatures. Logos load near the viewport and remain memory-only.
  XMLTV guide icons and artwork are still dropped by the parser and never fetched.
- **Regression tests re-run** (all pass): fetch 15 (+1 ignored), stream 13, hls 10, m3u 14, xmltv 13,
  guides 9, catalogue 10, sources 16; they cover private, loopback, reserved and metadata addresses,
  DNS answers, redirect re-checks, the catalogue host allowlist and https-only rule, size and time
  limits, credential rejection, error redaction, entity and size attacks, DRM and CORS.
- **Natively**: no CSP violation in any run; no token or upstream address in the page in any run;
  external links cannot take the app window off Kinora.
- **No control was weakened** by the D8 fixes (they touch time formatting, rendering and copy only).
- `npm audit`: 0 vulnerabilities (npm packages only; it does not cover Rust crates).
- `cargo audit` (RustSec, 1,386 advisories, 426 crates): no vulnerabilities; two warnings, both from
  Tauri's Linux GTK 3 stack (`tauri` → `muda` → `gtk` 0.18): `glib` 0.18.5 unsound
  (RUSTSEC-2024-0429, in an API Kinora does not call) and `proc-macro-error` unmaintained
  (RUSTSEC-2024-0370, build time only). They cannot be upgraded without Tauri moving off gtk-rs 0.18.
  `cargo deny check advisories` fails on the unmaintained crate under its default settings.

## Defects fixed in D8

1. **Live TV did not scale to large playlists** (13 s renders, over 1 s per scrolled frame, 18 s to
   tune at 10,000 channels). Fixed by paging guide rows and channel cards. Regression test:
   `src/screens/LiveScale.test.tsx`.
2. **Every Live TV render was slow** (about 215–320 ms in dev; 0.4–0.8 s to tune or step channels in
   the release build) because each time label built a new date formatter. Fixed in `clock()`.
   Regression test: `src/lib/time.test.ts` (same output; much cheaper than a formatter per call).
3. **A reordered catalogue table would mislabel entries** (a channel count read as the name).
   Fixed by reading table cells by content. Regression test:
   `an_upstream_format_change_is_read_safely` in `src-tauri/src/catalogue.rs`.
4. **The provider credit in Discovery was a link that did nothing** in the desktop app (no plugin
   to open outside addresses). It is now plain text with the address. Regression test: in
   `src/screens/DiscoveryFlows.test.tsx`.

## Remaining risks and untested items

- One machine, one distribution, one desktop session; the RPM was unpacked, not installed; no other
  packaging formats.
- fMP4/CMAF, HEVC, live sliding-window streams, alternate audio and subtitles untested; only Mux's
  two test streams were played in the packaged app.
- Discovery depends on one provider's generated file.
- The D8 large-input measurements describe the paged guide. The v0.6.2 virtualised path needs new
  scroll and memory measurements before the D8 figures can be treated as current.
- Saved addresses may carry tokens and are stored in plain text for the OS user (`README.md`).

## v0.6.2 follow-up audit (2026-12-02)

The statements above record the D8 release baseline and remain historical. Since that baseline,
Live TV has virtualised channel rows and CI has Android build jobs for both KinoraTV and Kinora
Remote. The successful run `46951832637` built the Android artifacts and passed its quality,
security, and platform build jobs. CI evidence does not replace device acceptance.

The Kinora Remote pairing screen now supports a desktop-generated QR payload and native Android
scanning. The payload is validated as a Kinora pairing URI with a private HTTPS IPv4 address, a
SHA-256 certificate fingerprint, and the numeric pairing PIN. The user must still confirm the
fingerprint before the app sends the PIN. The code change has not been verified against a real TV
or physical Android device.

Remaining items from the audit:

- The KinoraTV Android capability matrix and device-level acceptance runs are still outstanding.
- Schema 4 encrypts playlist and guide addresses before writing them to the per-user `0600` JSON
  file. The migration is atomic and leaves the original data untouched if encryption or decryption
  fails. The key is machine-derived and its salt is stored beside the file; this is not OS-keychain
  protection and does not protect against code running as the same user.
- Release signing remains blocked until the repository signing secret is confirmed. CI masks the
  value, so the workflow cannot safely diagnose or repair it automatically.
- PR #130 targets `main`; branch-local Docker success does not repair or merge its failing `main`
  base check.

## v0.6.2 local follow-up (2026-12-03)

The production frontend build passed after moving the command palette, shortcuts, remote control,
Trakt settings, and downloads overlays behind lazy imports. The entry JavaScript chunk fell from
1,649,824 bytes to 1,609,210 bytes (about 40 KB less); the current entry is 426.84 KB gzip. These
overlays now download when opened. HLS, DASH, and PDF remain separate lazy chunks.

The four overlay component suites passed (24 tests), and `npm run guard` passed across 968 files.
Earlier isolated Linux native smoke runs passed: fresh launch (15 checks), format playback (18), and
stream recovery (6). Those native runs predate this overlay split. The local Android debug APK build
for `aarch64` passed and was installed on a separate API 36 x86_64 AVD using the host GPU renderer.
Kinora opened setup, entered sample Home, and opened its navigation drawer without a fatal Android or
WebView error. The native status and navigation bar icons now follow Kinora's active light or dark
theme; both appearances were observed on-device. An initial software-renderer capture was corrupted,
so it is not used as UI evidence. The owner's existing AVD userdata image remained unchanged.
Playback, lifecycle recovery, TalkBack, and physical-device acceptance are still outstanding. The
release signing secret remains unconfirmed.

The mobile shell's theme tokens were checked in a production Chromium build at 393 x 852. The
translucent sidebar border had been mixing an opaque text color into a low-opacity border, making it
too bright. It now uses each theme's border token, the sidebar surface uses its own theme color, and
selected surfaces and metadata follow the active theme. Dark and light drawer appearances were
visually checked after the fix. The full frontend suite passed (189 files, 1,442 tests), as did the
5 performance-budget tests, `npm run build`, `npm run guard`, and Markdown lint.

The token review exposed another mismatch: semantic input, card, dialog, and text tokens were still
pinned to the default dark palette in the other themes. They now resolve from the active theme's
base surfaces and text values. Production Chromium computed-style checks confirmed that input,
modal, card, primary-text, and muted-text tokens follow all six themes. The focused theme and
sidebar suites passed (67 tests), the production build passed, and Markdown lint and
`git diff --check` passed.

The mobile navigation drawer now exposes dialog semantics, moves focus inside when opened, contains
Tab and Shift+Tab, and returns focus to the menu trigger on close. At 393 x 852, the production
Chromium accessibility tree showed the named dialog and keyboard checks confirmed both focus wraps
and Escape restoration. Its close control has a 44 x 44 CSS-pixel target for coarse pointers. The
sidebar regression suite covers focus entry, wrapping, and return.

The Rust suite passed (296 library tests and 3 updater-signature tests, 1 ignored), and clippy passed
with warnings denied. `npm audit --audit-level=high` found no vulnerabilities; `cargo deny` passed
advisories, licenses, bans, and sources. `cargo audit` reports one informational unmaintained-crate
warning for `chrono` in the lockfile. `chrono` is not in the active all-features, all-targets Cargo
dependency graph.

The updater cache now serializes concurrent checks and rechecks its five-minute cache after acquiring
the async gate. A local HTTP fixture reproduced eight simultaneous requests before the change; the
regression test now confirms those same eight callers produce one fetch. The full Rust suite passed
(297 library tests, 3 signature tests, 1 ignored), as did formatting and clippy with warnings denied.
`npm audit` found no vulnerabilities; `cargo deny` passed. The stricter guard with
`--check-untracked` reports 76 untracked worktree files, including existing design evidence and the
PlayerRecoveryStage files; these were preserved and not staged.

The shared technical media badges now use the active theme's semantic surface, text, and status
tokens. Poster and hero badge groups keep the dark token palette over artwork. The Light-theme
catch-up badge's translucent fill measured 4.32:1 against its label, so it now uses the theme surface;
its green label and border remain. Chromium rendering confirmed badge text contrast at or above
4.68:1 across all six themes. Light mobile at 375 px and dark compact desktop at 1024 px showed no
horizontal overflow; browser console reported no errors. The theme suite passed (60 tests), as did
typecheck and `git diff --check`.

---

## Release Readiness Overhaul (v0.6.0)

Verified on 2026-11-19 against `v0.6.0` baseline.

### Key Milestones Delivered

1. **UI Layout and Interpretation Corrections**:
   - Eliminated permanent split-column right-hand menus in `Movies.tsx` and `LiveTV.tsx`. Both now operate as contextual overlay drawers with backdrop blur, preventing page content shifting and eliminating placeholder empty states.
   - Resolved tablet/desktop breakpoint mismatch between `Sidebar.css` (previously 900px) and `global.css` (760px), eliminating phantom empty columns on the left.
   - Unified collapsed sidebar width to 76px across both CSS variables and component styling.
   - Cleaned up `Settings.css` 3-column grid declaration (`260px 1fr 340px` to `240px 1fr`), moving live preview and visual presets into the Appearance section and eliminating the 340px phantom right margin.
   - Added standard gutter padding (`var(--gutter, 24px)`) to `Recordings.tsx`, aligning its layout with all other application screens.

2. **Staging Environment Separation**:
   - Implemented dedicated staging configuration `src-tauri/tauri.staging.conf.json` with isolated bundle identifier `io.github.millsydotdev.kinora.staging`.
   - Guaranteed full data directory isolation (`~/.local/share/io.github.millsydotdev.kinora.staging/`), ensuring staging builds cannot touch production data.
   - Added `build:staging`, `tauri:dev:staging`, and `tauri:build:staging` npm scripts.
   - Injected `__APP_ENV__` via Vite configuration and exposed `APP_ENV`, `isStaging()`, `isProduction()` in `src/lib/native.ts`.

3. **Release Pipeline and Developer Experience**:
   - Authored comprehensive `docs/DEVELOPMENT-AND-RELEASE-WORKFLOW.md` detailing architecture, environment separation, secrets policy, CI/CD gates, and release procedures.
   - Verified full quality gate (`scripts/quality-gate.sh`): all 476 Vitest tests, 176 Cargo tests, multi-timezone invariance tests, Rust Clippy and formatting pass cleanly.
   - Documented explicit deployment, verification, and rollback procedures.

## Public README acceptance before merge to `main`

The final release README must be compared with the approved public presentation on `main` and reviewed independently before any release change is merged into `main`. The review must confirm that product identity, badges, feature and supported-source information, screenshots, installation guidance, architecture, and security claims remain accurate and that unfinished or unverified work is not presented as complete. The owner must approve the final README explicitly, with both independent-review evidence and owner approval recorded in the release PR. README approval is a required merge gate; branch CI or release approval does not replace it.

## Native playback and fullscreen recheck (2026-12-06)

The isolated Linux debug app was rechecked with the existing `scripts/native-smoke/` fixture generator and harness. Local fixtures regenerated successfully; the app used its per-run XDG data, cache, and config directories. Fresh setup passed 15/15 checks. Playback passed 18/18 checks: adaptive HLS, pause/resume, mute/volume, fullscreen enter/exit, AES-128 HLS, explicit DRM refusal, direct MP4, missing-segment recovery, slow-stream recovery, switching back, playback history, and token/address absence. A separate fullscreen phase passed 5/5, including a real WebDriver click to enter and exit Tauri window fullscreen and a real Escape action. All three runs reported no CSP violations.

This recheck exposed stale assumptions in the smoke harness, now corrected under `LOCAL-NATIVE-SMOKE-HARNESS-STALE-ASSUMPTIONS`: the channel link selector, cross-realm input setter, fullscreen assertion, and Escape dispatch did not match the current app. This is Linux debug/Vite evidence only. The packaged RPM, physical remote/gamepad input, other operating systems, and hardware playback remain unverified.

## Artwork role and identity correction (2026-12-06)

`LOCAL-BUNDLED-ARTWORK-ROLE-AND-ID-COLLISION` is corrected. A failing resolver regression reproduced a curated poster returned for a backdrop request, and a title-only match that could bind bundled art to another item. Lookup now requires an exact `movie:` or `series:` identity and reads the requested poster or backdrop field. The artwork engine no longer seeds poster files as backdrops, enrichment no longer stores a backdrop as a poster, and stale persisted embedded backdrop records from the old substitution are filtered on restore. Home, search, genre, discovery and detail surfaces now pass artwork to matching roles. Media-server and local-media backdrops and episode stills no longer fall back to unrelated poster/backdrop assets; local details use the existing variant-aware artwork IPC. The full frontend suite passed (201 files, 1,537 tests), TypeScript passed, and Rust passed (298 tests, 1 ignored, plus 3 updater verifier tests); new Rust fixtures verify role-specific reads and honest missing-artwork responses. `cargo audit` reports one allowed unmaintained-chrono advisory (`RUSTSEC-2026-0543`); `cargo deny` passed. External image dimensions, provider-account behavior and download/decode failure fallback were not verified by this correction.

## Safe artwork failure diagnostics (2026-12-06)

`LOCAL-ARTWORK-FAILURE-DETAILS-DROPPED` is corrected for typed artwork requests through `fetch_artwork`. Rust now returns an allowlisted reason and remaining retry delay alongside an absent image. The existing Artwork Diagnostics modal displays authentication required, rejected request, host unreachable, HTTP error, blocked address, timeout, size limit, regional restriction, invalid image and invalid URL states, with a forced retry action. The IPC parser rejects unknown reasons and retry delays beyond the existing 30-second retry window; the UI does not receive the source URL as part of the failure status. Rust passed (300 tests, 1 ignored, plus 3 updater verifier tests), the frontend suite passed (202 files, 1,540 tests), the native boundary tests passed (57/57), and TypeScript passed. Live provider failures, disk-cache read/write failures, WebView decode failures, and channel-logo/programme-art diagnostics remain outside this correction.
