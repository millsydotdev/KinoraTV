#!/usr/bin/env python3
"""Run the two explicit #075 native capture operators and strict verifier.

This is an evidence producer, not a mock or a replacement for the ordinary
17/17 application DVR smoke. It requires the exact candidate's separately
qualified Rust test executable, a fresh operator root, a non-root loopback-only
network namespace, and an explicitly pinned FFmpeg executable.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import subprocess
import sys
import time
import shutil
from types import SimpleNamespace

sys.dont_write_bytecode = True
GATE_PATH = Path(__file__).resolve().parents[1] / "scripts/native-smoke/verify-dvr-075-capture-evidence.py"
SPEC = importlib.util.spec_from_file_location("dvr075_gate", GATE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("pinned #075 evidence verifier is unavailable")
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)

OVERLAP_TEST = "dvr::tests::authored_timed_overlap_capture_and_storage_receipt"
TIMED_TEST = "dvr::tests::authored_paced_and_preprogramme_eof_preserve_native_programme_window"
OPERATORS = [
    "authored_timed_overlap_capture_and_storage_receipt",
    "authored_paced_and_preprogramme_eof_preserve_native_programme_window",
]
BUILD_FILES = {
    "rust-test-build.log",
    "rust-test-build.stderr.log",
    "rust-test-build-receipt.json",
    "rust-test.sha256",
}
SHA = re.compile(r"[a-f0-9]{64}\Z")
COMMIT = re.compile(r"[a-f0-9]{40}\Z")


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def distinct_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON receipt key")
        result[key] = value
    return result


def read_json(path: Path):
    return json.loads(GATE.raw(path), object_pairs_hook=distinct_pairs)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def require_leaf(path: Path, *, executable: bool = False) -> Path:
    meta = path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1, "linked or non-regular executable refused")
    if executable:
        require(os.access(path, os.X_OK), "executable bit is required")
    return path


def admission() -> None:
    require(os.geteuid() != 0, "#075 capture operator must run non-root")
    require(socket.if_nameindex() == [(1, "lo")], "#075 capture operator requires a loopback-only network namespace")


def fixture_command(ffmpeg: Path, family: str, out: Path) -> list[str]:
    require(family in {"a", "b"}, "unsupported authored fixture family")
    source = (
        "testsrc2=size=160x96:rate=12:duration=8"
        if family == "a"
        else "smptebars=size=160x96:rate=12:duration=8"
    )
    return [
        str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", source, "-t", "8", "-an",
        "-c:v", "mpeg2video", "-b:v", "700k", "-g", "24", "-bf", "0",
        "-pix_fmt", "yuv420p", "-muxdelay", "0", "-muxpreload", "0",
        "-f", "hls", "-hls_time", "2", "-hls_list_size", "0",
        "-hls_playlist_type", "vod", "-hls_flags", "independent_segments",
        "-hls_segment_filename", str(out / "segment_%d.ts"), str(out / "playlist.m3u8"),
    ]


def validate_authored_fixture(directory: Path, ffmpeg: Path, ffmpeg_seal: tuple) -> dict:
    names, files, frames, seal = GATE.sealed_replay(ffmpeg, ffmpeg_seal, directory)
    require(len(names) == 4, "authored source must contain exactly four native segments")
    require(sum(line.startswith(b"#EXTINF:2.000000") for line in files["playlist.m3u8"].splitlines()) == 4,
            "authored source must contain exactly four two-second segments")
    require(len(frames) == 96, "authored eight-second source must decode to exactly 96 frames")
    require(GATE.capture_seal(directory, sorted(p.name for p in directory.iterdir())) == seal,
            "authored source changed after decode")
    return {"files": {name: {"sha256": sha(data), "bytes": len(data)} for name, data in files.items()},
            "decodedFrameCount": len(frames), "decodedFrameSequenceSha256": sha(("\n".join(frames)+"\n").encode())}


def build_fixtures(inputs: Path, ffmpeg: Path, ffmpeg_seal: tuple, out: Path) -> dict:
    require(not os.path.lexists(inputs), "authored input root must be new")
    inputs.mkdir(mode=0o700)
    summaries = {}
    logs = []
    for family in ("a", "b"):
        directory = inputs / family
        directory.mkdir(mode=0o700)
        command = fixture_command(ffmpeg, family, directory)
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, timeout=45, check=False,
                                env={"PATH": "/usr/bin:/bin", "LANG": "C", "LC_ALL": "C"})
        require(len(result.stdout) <= 1024 * 1024, "fixture builder output exceeded bound")
        logs.append(f"family={family} exit={result.returncode}\n".encode() + result.stdout)
        require(result.returncode == 0, "pinned FFmpeg failed to author local fixture")
        summaries[family] = validate_authored_fixture(directory, ffmpeg, ffmpeg_seal)
    a = GATE.raw(inputs / "a" / "segment_0.ts")
    b = GATE.raw(inputs / "b" / "segment_0.ts")
    require(a != b, "authored fixture families must decode to distinct bytes")
    log_path = out / "fixture-build.log"
    with log_path.open("xb") as stream:
        stream.write(b"\n".join(logs))
        stream.flush()
        os.fsync(stream.fileno())
    return {"families": summaries, "fixtureBuildLogSha256": sha(GATE.raw(log_path))}


def safe_test_env(private_tmp: Path, input_dir: Path, overlap: Path, timed: Path) -> dict[str, str]:
    # Keep the native test process clear of credentials, provider proxies,
    # unrelated app configuration and inherited Cargo/Rust overrides.
    home = private_tmp / "home"
    home.mkdir(mode=0o700)
    return {
        "PATH": "/usr/bin:/bin",
        "LANG": "C",
        "LC_ALL": "C",
        "HOME": str(home),
        "TMPDIR": str(private_tmp),
        "KINORA_075_AUTHORED_HLS": str(input_dir),
        "KINORA_075_NATIVE_EVIDENCE": str(overlap),
        "KINORA_075_AUTHORED_OUTPUT": str(timed),
    }


def run_one(binary: Path, test_name: str, log: Path, env: dict[str, str], timeout_s: int) -> dict:
    require(not os.path.lexists(log), "native operator log must be fresh")
    command = [str(binary), "--exact", test_name, "--ignored", "--nocapture"]
    try:
        result = subprocess.run(command, cwd=binary.parent, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout_s,
                                check=False)
        output = result.stdout
        code = result.returncode
    except subprocess.TimeoutExpired as error:
        output = (error.stdout or b"") + b"\nFAIL: native test exceeded its strict operator timeout\n"
        code = 124
    require(len(output) <= 8 * 1024 * 1024, "native test output exceeded evidence bound")
    with log.open("xb") as stream:
        stream.write(output)
        stream.flush()
        os.fsync(stream.fileno())
    if code == 0:
        GATE.test_log(log, test_name.rsplit("::", 1)[-1])
    return {"name": log.name, "sha256": sha(GATE.raw(log)), "exit": code}


def replace_own_terminal(out: Path, previous: bytes | None, value: dict) -> None:
    target = out / "capture-run-terminal.json"
    if previous is not None:
        require(target.is_file() and not target.is_symlink() and GATE.raw(target) == previous,
                "terminal receipt changed before failure recording")
        target.unlink()
    GATE.atomic_report(target, value)


def invoke_verifier(out: Path, ffmpeg: Path, expected_commit: str, attempt: str) -> subprocess.CompletedProcess:
    command = [
        sys.executable, "-I", str(GATE_PATH),
        "--authored", str(out / "inputs"),
        "--overlap", str(out / "overlap"),
        "--timed", str(out / "timed"),
        "--overlap-log", str(out / "overlap-native.log"),
        "--timed-log", str(out / "timed-native.log"),
        "--ffmpeg", str(ffmpeg),
        "--output", str(out / "capture-review.json"),
        "--decoded-output", str(out / "decoded.json"),
        "--run-start", str(out / "capture-run-start.json"),
        "--run-terminal", str(out / "capture-run-terminal.json"),
        "--native-binary", str(read_json(out / "rust-test-build-receipt.json")["binary"]),
        "--build-source", str(out.parent / "native-source"),
        "--build-receipt", str(out / "rust-test-build-receipt.json"),
        "--build-log", str(out / "rust-test-build.log"),
        "--build-stderr", str(out / "rust-test-build.stderr.log"),
        "--expected-commit", expected_commit,
        "--attempt", attempt,
    ]
    return subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, timeout=150, check=False,
                          env={"PATH": "/usr/bin:/bin", "LANG": "C", "LC_ALL": "C"})


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True, help="fresh qualified operator root")
    parser.add_argument("--expected-commit", required=True)
    parser.add_argument("--expected-tree", required=True)
    parser.add_argument("--build-receipt-sha256", required=True)
    parser.add_argument("--ffmpeg", type=Path, required=True)
    parser.add_argument("--ffmpeg-sha256", required=True)
    parser.add_argument("--test-timeout-s", type=int, default=180)
    args = parser.parse_args()

    admission()
    require(args.root.is_absolute(), "absolute qualified root required")
    require(COMMIT.fullmatch(args.expected_commit) and COMMIT.fullmatch(args.expected_tree),
            "exact lowercase candidate commit and tree required")
    require(SHA.fullmatch(args.build_receipt_sha256) and SHA.fullmatch(args.ffmpeg_sha256),
            "exact SHA-256 build and FFmpeg pins required")
    require(60 <= args.test_timeout_s <= 300, "native test timeout must remain within 60–300 seconds")
    root = GATE.ordinary_directory(args.root)
    out = GATE.ordinary_directory(root / "out")
    source = GATE.ordinary_directory(root / "native-source")
    build_receipt = out / "rust-test-build-receipt.json"
    build_log = out / "rust-test-build.log"
    build_stderr = out / "rust-test-build.stderr.log"
    native_binary = Path(read_json(build_receipt)["binary"])
    require(GATE.sha(GATE.raw(build_receipt)) == args.build_receipt_sha256,
            "qualified Rust build receipt SHA does not match explicit admission")
    require(GATE.git_read(source, "rev-parse", "HEAD").decode().strip() == args.expected_commit
            and GATE.git_read(source, "rev-parse", "HEAD^{tree}").decode().strip() == args.expected_tree,
            "source commit/tree does not match explicit admission")
    build = GATE.validate_build(SimpleNamespace(
        build_receipt=build_receipt, build_log=build_log, build_stderr=build_stderr,
        native_binary=native_binary, build_source=source,
    ), args.expected_commit, args.expected_tree)
    require(all(not os.path.lexists(out / name) for name in ("inputs", "overlap", "timed")),
            "operator input/capture directories must be new")
    existing = {path.name for path in out.iterdir()}
    require(existing == BUILD_FILES, "operator root has stale, linked or unexpected output")
    ffmpeg = require_leaf(args.ffmpeg.absolute(), executable=True)
    ffmpeg_seal = GATE.sealed_digest(ffmpeg, GATE.MAX_FILE)
    require(ffmpeg_seal[1] == args.ffmpeg_sha256, "FFmpeg bytes differ from explicit SHA-256 pin")

    inputs = out / "inputs"
    overlap = out / "overlap"
    timed = out / "timed"
    fixture = build_fixtures(inputs, ffmpeg, ffmpeg_seal, out)
    timed.mkdir(mode=0o700)
    attempt = secrets.token_hex(16)
    started_ns = time.time_ns()
    start = {
        "version": 1, "stage": "started", "attempt": attempt,
        "commit": args.expected_commit, "tree": args.expected_tree,
        "buildReceiptSha256": build["buildReceiptSha256"],
        "nativeBinarySha256": build["nativeBinarySha256"],
        "ffmpegSha256": ffmpeg_seal[1], "operators": OPERATORS,
        "createdNs": started_ns, "fixture": fixture,
    }
    GATE.atomic_report(out / "capture-run-start.json", start)
    start_sha = GATE.sha(GATE.raw(out / "capture-run-start.json"))
    temp = root / "private-tmp"
    require(not os.path.lexists(temp), "fresh private temp root required")
    temp.mkdir(mode=0o700)
    env = safe_test_env(temp, inputs, overlap, timed)
    logs = {}
    try:
        logs["overlap"] = run_one(native_binary, OVERLAP_TEST, out / "overlap-native.log", env, args.test_timeout_s)
        require(logs["overlap"]["exit"] == 0, "native overlap test failed; no successful terminal receipt")
        logs["timed"] = run_one(native_binary, TIMED_TEST, out / "timed-native.log", env, args.test_timeout_s)
        require(logs["timed"]["exit"] == 0, "native timed capture test failed; no successful terminal receipt")
        artifact_manifest = GATE.artifact_inventory(out)
        terminal = {
            "version": 1, "stage": "terminal-success", "attempt": attempt,
            "commit": args.expected_commit, "tree": args.expected_tree,
            "startSha256": start_sha, "buildReceiptSha256": build["buildReceiptSha256"],
            "nativeBinarySha256": build["nativeBinarySha256"], "ffmpegSha256": ffmpeg_seal[1],
            "completedNs": time.time_ns(), "logs": logs,
            "artifactAttempt": attempt, "artifacts": artifact_manifest,
        }
        GATE.atomic_report(out / "capture-run-terminal.json", terminal)
        terminal_bytes = GATE.raw(out / "capture-run-terminal.json")
        verify = invoke_verifier(out, ffmpeg, args.expected_commit, attempt)
        verifier_log = out / "capture-review-verifier.log"
        with verifier_log.open("xb") as stream:
            stream.write(verify.stdout[:1024 * 1024])
            stream.flush()
            os.fsync(stream.fileno())
        if verify.returncode != 0:
            fail = {
                "version": 1, "stage": "terminal-failure", "attempt": attempt,
                "commit": args.expected_commit, "tree": args.expected_tree,
                "startSha256": start_sha, "nativeBinarySha256": build["nativeBinarySha256"],
                "ffmpegSha256": ffmpeg_seal[1], "completedNs": time.time_ns(),
                "logs": logs, "verifierExit": verify.returncode,
                "verifierLogSha256": sha(GATE.raw(verifier_log)),
            }
            replace_own_terminal(out, terminal_bytes, fail)
            raise ValueError("strict capture verifier failed; terminal retained as failure")
        print("PASS: exact #075 native capture operators and strict six-export decode/review")
        print(f"capture-review.json sha256={sha(GATE.raw(out / 'capture-review.json'))}")
        print(f"decoded.json sha256={sha(GATE.raw(out / 'decoded.json'))}")
        return 0
    except BaseException as error:
        terminal_path = out / "capture-run-terminal.json"
        if os.path.lexists(out / "capture-run-start.json") and os.path.lexists(terminal_path):
            try:
                existing_terminal = read_json(terminal_path)
                if existing_terminal.get("stage") == "terminal-success":
                    previous = GATE.raw(terminal_path)
                    GATE.require(existing_terminal.get("attempt") == attempt,
                                 "terminal success belongs to a different attempt")
                    fail = {
                        "version": 1, "stage": "terminal-failure", "attempt": attempt,
                        "commit": args.expected_commit, "tree": args.expected_tree,
                        "startSha256": start_sha, "nativeBinarySha256": build["nativeBinarySha256"],
                        "ffmpegSha256": ffmpeg_seal[1], "completedNs": time.time_ns(),
                        "logs": dict(logs), "failure": str(error)[:500],
                    }
                    replace_own_terminal(out, previous, fail)
            except BaseException as terminal_error:
                print(f"FAIL: could not seal terminal failure: {terminal_error}", file=sys.stderr)
        elif os.path.lexists(out / "capture-run-start.json") and not os.path.lexists(terminal_path):
            logs_state = dict(logs)
            for role, name in (("overlap", "overlap-native.log"), ("timed", "timed-native.log")):
                path = out / name
                if role not in logs_state and path.is_file() and not path.is_symlink():
                    logs_state[role] = {"name": name, "sha256": sha(GATE.raw(path)), "exit": 1}
            GATE.atomic_report(out / "capture-run-terminal.json", {
                "version": 1, "stage": "terminal-failure", "attempt": attempt,
                "commit": args.expected_commit, "tree": args.expected_tree,
                "startSha256": start_sha, "nativeBinarySha256": build["nativeBinarySha256"],
                "ffmpegSha256": ffmpeg_seal[1], "completedNs": time.time_ns(),
                "logs": logs_state, "failure": str(error)[:500],
            })
        print(f"FAIL: #075 capture operator did not qualify: {error}", file=sys.stderr)
        return 1
    finally:
        if temp.is_dir() and not temp.is_symlink():
            shutil.rmtree(temp)


if __name__ == "__main__":
    raise SystemExit(main())
