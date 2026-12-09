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

## Artwork, Sources and playback evidence

After the shared native/browser slot is released, the generated fixture-backed proof can run in an isolated profile:

```bash
export KINORA_SMOKE_DIR=/home/millsy/Downloads/KinoraTV-Artwork-Sources-Proof
bash scripts/native-smoke/make-fixtures.sh
python3 scripts/native-smoke/server.py "$KINORA_SMOKE_DIR/fx" 18765 "$KINORA_SMOKE_DIR/fixture.log" &
npm run dev &
(cd src-tauri && cargo build --features loopback-fixtures)
bash scripts/native-smoke/run.sh artwork dev artwork-sources
bash scripts/native-smoke/run.sh artwork dev artwork-restart
```

The first phase covers a failed playlist read followed by retry, imports two channels with distinct feed-suffixed TVG IDs and generated PNG logos that both match one base guide ID, checks both logos decode and both guide rows resolve, and records pause/resume current-time samples. The second phase launches the same disposable profile again and checks saved sources and guide matching. Screenshots and playback/decode metadata are saved under `$KINORA_SMOKE_DIR`; the phase prints each assertion result. Keep the runner exclusive and wait for QA's explicit release before running these commands.

## Run

```bash
export KINORA_SMOKE_DIR=/tmp/kinora-smoke
bash scripts/native-smoke/make-fixtures.sh                     # rebuild each day: guide times are relative
python3 scripts/native-smoke/server.py $KINORA_SMOKE_DIR/fx 18765 $KINORA_SMOKE_DIR/fixture.log &
npm run dev &                                                  # dev phases load the UI from Vite
(cd src-tauri && cargo build --features loopback-fixtures)     # dev phases fetch 127.0.0.1 fixtures

S=scripts/native-smoke/run.sh
# Environment A: one profile used start to finish (each phase builds on the previous ones).
for p in fresh playback formats recovery fullscreen guide associate perf discovery discovery-more restart perms external-link; do bash $S A dev $p; done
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

The wrapper waits up to 30 seconds for each required HTTP service before launching the driver.
Set `KINORA_SMOKE_READY_TIMEOUT_S` to change that startup wait independently of the test runtime
budget. HTTP errors do not count as ready; intentionally offline phases skip their fixture check.

Long profiling runs can use a hidden X server so they do not keep a desktop window open:

```bash
xvfb-run -a bash scripts/native-smoke/run.sh soak-headless dev soak host
```

Set `KINORA_SOAK_S=600` for a 10-minute playback sample. The native smoke wrapper preserves the
display selected by `xvfb-run`, saves RSS samples during the run, and exits non-zero on failed checks.
`perf` and `release-perf` always enforce `scripts/native-smoke/performance-budget.json`; set
`KINORA_PERFORMANCE_BUDGET_FILE` only to select a different explicit budget. Both phases enforce
vertical and horizontal scroll p95 plus sampled per-process peak and end-to-start RSS growth.
Process RSS is sampled once per second outside the two scroll measurements; the scroll windows
pause sampling to avoid adding profiler work to frame timings. `soak` enforces each process peak and
end-to-start RSS growth from its 30-second samples when a budget file is configured.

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
