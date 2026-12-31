# Native smoke tests

End-to-end checks that drive the real Kinora window through `tauri-driver`, one app launch per
phase. They were used for the Gate D8 release-readiness report (`docs/RELEASE-READINESS.md`).

## Safety

- Every launch runs with `XDG_DATA_HOME`, `XDG_CACHE_HOME` and `XDG_CONFIG_HOME` set to
  `$KINORA_SMOKE_DIR/env-<name>/…` (default `/tmp/kinora-smoke`), so the app never reads or writes
  your real Kinora data. Check it yourself: hash `~/.local/share/io.github.millsydotdev.kinora`
  before and after a run.
- One app instance at a time: `run.sh` prints the Kinora and driver processes before and after.
- `ns` runs everything inside `unshare -rn` (a network namespace with only loopback) to test
  offline behaviour. It stops only the processes it started.
- Local fixtures only, except the release smoke phases that read a user-supplied source index
  (`discovery`, `release`) and play Mux's public HLS test stream (`release`).

## Needs

`tauri-driver` (`cargo install tauri-driver`), `WebKitWebDriver`, Node, Python 3, `ffmpeg` with
libx264 and AAC, `unshare`, and a Wayland or X session.

## Podcast publisher and sleep/readability native product checks

Hosted native CI now also requires `podcast-credit-251` and `sleep-night-091` on
the same exact fixture-only development binary and disposable profile after
`fresh`, `playback` and `guide`. It generates a new 30-second AAC/M4A test tone
with the checked-in ffmpeg recipe, probes it with ffprobe, verifies its
fast-start layout and records its exact SHA-256, tool versions and source
recipe hash. The encoded file is local to the disposable runner and is not
published. The run retains the proof manifest, native driver logs, independent
per-phase terminal status and relevant screenshots.

For a separate retained-media replay, use an authorized local copy of the
historical M4A or MP3 as `KINORA_250_AUTHORED_MEDIA` with
`KINORA_251_FIXTURE_MODE=retained`; the operator requires exact SHA-256
`15acbd5a7874d049c36c57a45e780ab76d5969cc853fe4d461f7aeafdaefc646`.
Do not copy retained media into Git, public CI, or a release. The generated CI
fixture is intentionally distinct and never reported as the retained one.
Run the two phases only with a fresh disposable initialized profile and the
qualified WebKitGTK/native driver, fixture service and Vite. Existing
`host` CI uses the fixture-only dev feature and local fixture addresses;
`ns` is available for a separately qualified loopback-only run if its host
permits user/network namespaces. No general network-isolation assertion is
made for the host-mode job.

These checks observe real native app source admission, owner vault, encoded
playback and publisher credit, and actual app quiet-mode graph, captions,
timer cancellation, programme expiry and playback resume. They are not
physical TV/remote, speakers, OS suspend, installed-package or platform
certification. A failed or unavailable prerequisite is not a pass.

## Native finite podcast manual seek (#250 scoped gate)

The separate mandatory `podcast-seek-250` phase uses the same independently
qualified generated 30-second AAC-LC M4A and private software sink as #251,
but a new exact `env-ci-podcast-seek-250` profile. It admits the actual feed
through Sources, reads back the native subscription/episode vault, verifies
the exact decoded Blob bytes, pauses the advancing actual decoder and reads
its saved owner checkpoint. Genuine native range pointer and keyboard
actions then have to produce the matching trusted `seeked` on that exact
paused decoder before the single actual owner progress write/readback. The
observer delegates the original Storage write and never supplies events,
ranges, clocks, source or progress. It also verifies real same-decoder
resume and eventual old-owner retirement. The evidence records actual
ordered events and screenshots, not the fixture's target alone.

A current run that refuses the range, lands outside the 50-ms decoder
tolerance, writes ahead of its matching seeked, cannot read its checkpoint,
or cannot qualify the actual instrument is a failure. This is bounded
native finite-direct podcast proof only. It does not accept the whole
S07.3 direct/HLS/native cancellation, DASH scope, queue/end, audio/video
ownership or physical platform requirements, nor prove external streams.

## Native Downloads lifecycle (#090)

Hosted native CI also requires `run-download-090-isolated.sh` after the
preceding native smoke phases. It uses the same checked-out fixture-only
binary, qualified native driver and Xvfb/D-Bus runtime, but starts its own Vite
and fixture server in one loopback-only network namespace after dropping
privileges and inherited environment. All three native launches use a
separate **new** `env-download-090` under the disposable smoke root. Do not
reuse its data directory or copy a real user profile into it. If the required
network namespace or native runtime is unavailable, the gate fails, with no
fallback to connected host networking.

The three dependent native launches generate and hash their own authored
65-second WAV test signals and RSS feed, observe actual transfer progress,
pause, same-owner restart and strong-validator Range continuation, then active
cancel cleanup, HTTP 403 refusal and deliberate retry. The third launch
verifies the authored media endpoint refuses access (503), and observes
actual saved WAV decoding, seek, Keep and confirmed Delete while unrelated
saved items remain intact. Known adaptive/rights-descriptor controls are
disabled and must not request the disallowed file. The native storage probe
is real; no disk filling is performed. A separate controlled native capacity
regression covers known low-space refusal.

Each phase gets a 30-second per-service readiness bound, 180-second native
smoke bound and 270-second outer launcher/cleanup cap; the isolated chain
has a 900-second outer cap. Every running app must report the exact revision
prefix and disposable data directory through actual native IPC. Its process
must match the exact binary hash/build manifest, use the same qualified
network namespace, and have a distinct PID; each prior PID must exit before
the next phase launches. A failed stage fails the required job and marks
dependent stages NOT RUN; it does not restart them against stale state.
Logs, source hashes, generated-media hashes, identity and exit receipts,
scoped request evidence and screenshots are retained in the existing native
evidence artifact. Audio files and the disposable native data directory are
not included. No external provider use, physical-device, actual full-disk,
DRM detection or installed-package certification is implied. The earlier
host-mode smoke phases keep their existing scope; only this Downloads chain
asserts loopback-only networking.

For a separately authorized native run, use the same checked-out binary,
qualified Xvfb/D-Bus and disposable CI prerequisites, including an exact
`identity.txt` build manifest created by the native CI driver, and invoke
`run-download-090-isolated.sh`. The usual native CI invocation is preferred;
never run the chain against a live profile.

## Run

```bash
export KINORA_SMOKE_DIR=/tmp/kinora-smoke
bash scripts/native-smoke/make-fixtures.sh                     # rebuild each day: guide times are relative
python3 scripts/native-smoke/server.py $KINORA_SMOKE_DIR/fx 18765 $KINORA_SMOKE_DIR/fixture.log &
VITE_KINORA_NATIVE_SMOKE_PLATFORM_READ=1 npm run dev &         # disposable dev smoke only; opt in to exact read-receipt pause
(cd src-tauri && cargo build --features loopback-fixtures)     # dev phases fetch 127.0.0.1 fixtures

S=scripts/native-smoke/run.sh
# Environment A: one profile used start to finish (each phase builds on the previous ones).
for p in fresh playback formats recovery fullscreen guide associate perf discovery discovery-more restart perms external-link; do bash $S A dev $p; done
# Self-contained: imports its own DVR playlist and guide, plays a 70 s sliding window,
# checks a rewind beyond 30 s plus Jump to Live, and checks recording schedule persistence.
bash $S A dev dvr
for p in offline offline-all discovery-stale-offline; do bash $S A dev $p ns; done   # no internet; offline-all: no fixtures either
bash $S A dev removeguide; bash $S A dev removal
# Clock changes: a zone with a change within the guide's 7 days (KINORA_DST_DAY / KINORA_DST_TICKS for others).
bash $S B dev dst host America/New_York
# Guide edge cases, refusals and a real-world guide, in local UK time.
for p in guide-edge guide-errors realguide; do bash $S F dev $p host Europe/London; done
```

Input ownership and PageHeader focus can be captured with `bash $S I dev input-ownership host`.
The phase uses native WebDriver pointer and keyboard actions in a disposable profile. Its remote
step simulates a trusted directional key while TV presentation is enabled; it does not claim
physical remote or gamepad coverage. The first screenshot captures the cold disposable profile
after opening a PageHeader route without user input. Screenshots are written to `$KINORA_SMOKE_DIR/screenshots/`.

The application-wide gate (`npm run test:gate`) runs the local fixture-backed `fresh` phase in
a new temporary profile when the executable, drivers, fixture server and Vite are ready. The
temporary profile and driver log path are printed. If prerequisites are unavailable, the report
says `NOT RUN` for Gate 5 even if Gates 0-4 pass. Invalid phase names fail before starting a driver
or creating a profile.

The `fresh` development phase requires the explicit Vite opt-in above to hold one actual
native operating-mode read receipt (Standalone or Client) while exercising focus ownership.
The read is never substituted, the immutable Tauri invoke bridge is untouched, and the pause
automatically releases after 20 seconds or exact cancel. Ordinary development and production
builds do not expose this probe; packaged release verification uses the release phases.

The separate `staging-fixture` phase is for an already built unsigned staging Debian package. It
does not use `fresh` or Vite. Before running, create a new owner-only `/tmp/kinora-051-*` root,
generate the authored fixtures with `make-fixtures.sh`, and place the exact `.deb` inside that root.
Supply the exact source SHA, package SHA256, executable SHA256 and an explicit disposable admission
value. The wrapper verifies package name/version, extracts the exact-hash package into a fresh
private directory, checks the `usr/bin/kinora-staging` executable hash, and refuses retained data
roots or host-network execution. It starts the existing
loopback fixture server inside the existing namespace, uses only the staging app identity, adds an
authored playlist carrying a synthetic sentinel, browses to its HLS channel, and requires the real
video clock to advance. The app's stdout and stderr are redirected by a private wrapper to separate
0600 files; a bounded scanner checks those files for the sentinel and performs an in-memory positive
detection control. It never scans or reports raw fixture-server logs or page markup as native
log evidence.

Example, after a package is available:

```bash
export KINORA_SMOKE_DIR=/tmp/kinora-051-run-001
mkdir -m 700 "$KINORA_SMOKE_DIR"
KINORA_SMOKE_DIR="$KINORA_SMOKE_DIR" bash scripts/native-smoke/make-fixtures.sh
cp /path/to/verified/kinora-staging.deb "$KINORA_SMOKE_DIR/kinora-staging.deb"
KINORA_SMOKE_DIR="$KINORA_SMOKE_DIR" KINORA_051_DISPOSABLE=1 \
  KINORA_051_EXPECTED_SHA="$SOURCE_SHA" \
  KINORA_051_STAGE_DEB="$KINORA_SMOKE_DIR/kinora-staging.deb" \
  KINORA_051_STAGE_PACKAGE_SHA256="$PACKAGE_SHA256" \
  KINORA_051_STAGE_BINARY_SHA256="$STAGING_BINARY_SHA256" \
  bash scripts/native-smoke/run.sh ci-staging-fixture staging staging-fixture ns
```

This phase only qualifies the isolated Linux staging fixture flow after package creation. It does
not install the package, prove signature/updater behavior, or replace the four-platform staging
workflow or installed/restart acceptance.

The wrapper waits up to 30 seconds for each required HTTP service before launching the driver.
Set `KINORA_SMOKE_READY_TIMEOUT_S` to change that startup wait independently of the test runtime
budget. HTTP errors do not count as ready; intentionally offline phases skip their fixture check.

Long profiling runs can use a hidden X server so they do not keep a desktop window open:

```bash
xvfb-run -a bash scripts/native-smoke/run.sh soak-headless dev soak host
```

Set `KINORA_SOAK_S=600` for a 10-minute playback sample. The native smoke wrapper preserves the
display selected by `xvfb-run`, saves RSS samples during the run, and exits non-zero on failed checks.
To enforce the checked-in reference limits during profiling, set
`KINORA_PERFORMANCE_BUDGET_FILE=scripts/native-smoke/performance-budget.json`; scroll runs enforce
vertical p95 and soak runs enforce each process peak and end-to-start RSS growth.

Storage edge cases each need a prepared `env-<name>/data/io.github.millsydotdev.kinora/sources/sources.json`
(`migration`: a schema 1 file with a file-origin source; `future`: `{"version":3,…}`; `corrupt`:
truncated JSON), then `bash $S <name> dev <phase>`.

Packaged release: build with `npm run tauri:build`, unpack the RPM without installing it
(`rpm2cpio …rpm | cpio -idm` inside `$KINORA_SMOKE_DIR/pkg`), then:

```bash
for p in release release-player release-restart; do bash $S R release $p; done
bash $S R release release-offline ns; bash $S R release release-removal; bash $S R release external-link
bash $S S release release-perf; bash $S T release realguide
```

A 23-hour (clocks-forward) day needs a faked clock when no real zone changes within the guide's
week. libfaketime works without installing it: `dnf download libfaketime`, check it with `rpm -K`,
unpack with `rpm2cpio … | cpio -idm` into `$KINORA_SMOKE_DIR/faketime`, then for example
`LD_PRELOAD=$KINORA_SMOKE_DIR/faketime/usr/lib64/libfaketime.so.1 FAKETIME='@2027-03-26 12:00:00' FAKETIME_DONT_FAKE_MONOTONIC=1 KINORA_DST_DAY='28 Mar' KINORA_DST_TICKS=46 bash $S G dev dst host Europe/London`.
Release builds cannot reach 127.0.0.1 (checked by the `release` phase), so they import files and use
the public test stream instead.

`release-perf` profiles the packaged UI with those imported files. The source refresh and local HLS/AES
playback trace belongs to the dev `perf` phase, which runs with the loopback fixture server.

Each line printed is `PASS`, `FAIL` or `NOTE` (a measurement). Timings depend on the machine and on
whether React runs in development (Vite) or production (release) mode.
The `soak` phase also writes a JSON RSS trace under `$KINORA_SMOKE_DIR` with elapsed-time process
samples and per-process baseline, peak, final, and growth values. If `KINORA_PERFORMANCE_BUDGET_FILE`
is set, it enforces each configured process's peak and growth limits and fails when a measurement is
missing or exceeds its limit.

### Dedicated #075 DVR schedule authority gate

`ci.sh` also runs `dvr-075` after the existing native phases, using a distinct
fresh `env-ci-dvr-075` profile under the owned `KINORA_SMOKE_DIR`. The runner
requires the existing fixture server and development-only native executable.
For a qualified disposable runner with those prerequisites already running:

```sh
KINORA_DVR_075_DISPOSABLE=1 KINORA_SMOKE_TIMEOUT_S=600 \
  bash scripts/native-smoke/run.sh ci-dvr-075 dev dvr-075 host Europe/London
```

The operator refuses an existing data root, creates only an owned 64 MiB DVR
quota configuration and authored programme guide, and never fills disk or
records an owner's media. It proves actual programme eligibility, exact
schedule-write rollback/retry, padding-only overlap consent, full peer-row
preservation, cancellation/deletion and fresh-document readback, not native
process recovery, actual capture timing, retention/protection cleanup,
physical-device or packaged-install acceptance. The literal #075 remains
open until the other required outcomes have their own genuine evidence.
