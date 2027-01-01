# #075 capture operator workpack

This workpack adds the missing producer for the existing #075 evidence gate. It runs the exact two ignored Rust capture tests in the candidate's separately qualified `kinora_lib` test executable; it does not substitute the 17/17 UI/DVR smoke or fabricate any capture output.

## Exact prerequisites

- Clean, sterile checkout at the admitted commit/tree under `$ROOT/native-source`.
- `scripts/native-smoke/build-dvr-075-qualified-test.py` has already created the fresh test executable and four build receipts under `$ROOT/out` using `$ROOT/native-target`; the builder must be run in a non-root loopback-only namespace with a clean offline Cargo cache.
- The pinned FFmpeg executable is an ordinary executable and its exact SHA-256 is supplied.
- `$ROOT` and `$ROOT/out` are fresh, private directories. Existing input/capture receipts are rejected.
- This is local synthetic media and actual in-process `DvrEngine`/native capture code. The test-only network namespace has only loopback. No live service, account, customer media, package install, production source or physical-device claim is involved.

## Qualification commands

Run the existing strict-source builder first:

```sh
mkdir -m 700 "$ROOT" "$ROOT/out"
python3 -IB scripts/native-smoke/build-dvr-075-qualified-test.py \
  --source "$ROOT/native-source" --out "$ROOT/out" \
  --expected-commit "$COMMIT" --cargo-cache "$CARGO_CACHE" --timeout-s 300
```

Then run this operator in the same qualified loopback-only namespace:

```sh
python3 -IB dvr/run_dvr075.py \
  --root "$ROOT" --expected-commit "$COMMIT" --expected-tree "$TREE" \
  --build-receipt-sha256 "$BUILD_RECEIPT_SHA256" \
  --ffmpeg "$FFMPEG" --ffmpeg-sha256 "$FFMPEG_SHA256"
```

The operator authors two local, distinct, finite eight-second MPEG-TS HLS fixtures using only the pinned FFmpeg binary, checks each source is exactly four two-second segments / 96 decoded frames, runs both exact ignored Rust tests against those bytes, and invokes the existing strict verifier. Only if the native test receipts and six exported media files pass replay/byte/owner/retention checks are terminal success, `decoded.json` and `capture-review.json` retained. Any operator or verifier error exits nonzero and records a terminal-failure receipt.

Focused qualification from this workpack:

```sh
python3 -IB dvr/run_dvr075.py --help
python3 -IB dvr/test_run_dvr075.py
```

The focused test checks fail-closed admission and authors/decodes the exact synthetic fixture shape. It is not a captured recording and does not count as #075 runtime acceptance. Actual ignored Rust tests require the qualified test binary; no such binary is available in this scratch environment because Rust/Cargo is not installed. No runtime capture receipt is claimed by this workpack.

## Integration point

The documented invocation belongs in a bounded hosted Linux native capture job after the exact test binary build and before its artifact upload. Keep it separate from the existing fixture-only application `cargo build` and the 17/17 DVR UI smoke. Integrate only where the runner can provide the non-root loopback-only network namespace and clean offline Cargo cache the builder requires. The existing verifier and builder are unchanged.

## Exact source review

Base is `84de2cd78072fdca495ee19f8f7a08cf28495cd5` / tree `64e69761ac25d9fc75a42ba24c59e8b664d57391`. The operator was checked against the actual pinned `src-tauri/src/dvr.rs` blob `95c846d3875c207f86b0219d1c7eb3b971967516`, existing strict verifier blob `ab4fbe780329fb1239fc25fe4bd0d7b7fcabf4cc`, and existing builder blob `93936d291cad886d3074503cf8d0b535b5db75a7`. Both exact ignored test names and every path/receipt field are bound to those current sources. The accompanying integration patch adds the normal hosted CI job and runner wrapper; it does not edit the active PR.
