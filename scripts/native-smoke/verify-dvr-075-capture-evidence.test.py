"""Lightweight safety regressions: disposable byte fixtures, no FFmpeg/native execution."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location("dvr075",Path(__file__).with_name("verify-dvr-075-capture-evidence.py"))
gate=importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class EvidenceSafety(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name).resolve()
        self.addCleanup(self.temp.cleanup)
        self.capture=self.root/"capture"
        self.capture.mkdir()
        self.ffmpeg=self.root/"ffmpeg-fixture"
        self.ffmpeg.write_bytes(b"not an executable; mocked decoder only")
        self.seal=gate.sealed_digest(self.ffmpeg,gate.MAX_FILE)
        self.names=[f"segment_{i}.ts" for i in range(4)]
        self.manifest=("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n"
                       +"".join(f"#EXTINF:2.000000,\n{name}\n" for name in self.names)
                       +"#EXT-X-ENDLIST\n").encode()
        (self.capture/"playlist.m3u8").write_bytes(self.manifest)
        for i,name in enumerate(self.names):
            (self.capture/name).write_bytes(b"\x47"+bytes([i])*187)

    def test_unsafe_duplicate_manifest_and_extra_files_refused(self):
        target=self.capture/"playlist.m3u8"
        target.write_bytes(self.manifest.replace(b"segment_1.ts",b"segment_0.ts"))
        with self.assertRaises(ValueError):gate.checked_manifest(self.capture)
        target.write_bytes(self.manifest.replace(b"#EXT-X-VERSION:3",b'#EXT-X-KEY:METHOD=AES-128,URI="https://foreign.example/key"'))
        with self.assertRaises(ValueError):gate.checked_manifest(self.capture)
        target.write_bytes(self.manifest)
        (self.capture/"unexpected").write_bytes(b"other owner")
        with self.assertRaises(ValueError):gate.checked_manifest(self.capture)

    def test_swapped_segment_bytes_and_reentrant_decode_drift_refused(self):
        names,files=gate.checked_manifest(self.capture)
        wrong=dict(files)
        wrong[names[0]],wrong[names[1]]=files[names[1]],files[names[0]]
        with patch.object(gate,"replay",return_value=["same decoded frame"]):
            with self.assertRaises(ValueError):
                gate.check_capture(self.ffmpeg,self.seal,self.capture,self.capture,names,wrong,["same decoded frame"])
        def changed(*_):
            target=self.capture/names[0]
            target.write_bytes(b"\x47"+b"x"*187)
            return ["same decoded frame"]
        with patch.object(gate,"replay",side_effect=changed):
            with self.assertRaises(ValueError):gate.sealed_replay(self.ffmpeg,self.seal,self.capture)

    def test_ffmpeg_replacement_after_decode_refused(self):
        def changed(*_):
            data=self.ffmpeg.read_bytes()
            self.ffmpeg.unlink()
            self.ffmpeg.write_bytes(data)
            return ["mock frame"]
        with patch.object(gate,"replay",side_effect=changed):
            with self.assertRaises(ValueError):gate.sealed_replay(self.ffmpeg,self.seal,self.capture)

    def log(self,path,name):
        path.write_text(f"running 1 test\ntest dvr::tests::{name} ... ok\n"
                        "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured\n")

    def test_mixed_or_duplicate_log_and_duplicate_json_refused(self):
        log=self.root/"operator.log"
        self.log(log,"authored_example")
        self.assertTrue(gate.test_log(log,"authored_example"))
        log.write_text(log.read_text()+"test dvr::tests::foreign ... ok\n")
        with self.assertRaises(ValueError):gate.test_log(log,"authored_example")
        bad=self.root/"receipt.json"
        bad.write_text('{"attempt":"a","attempt":"b"}')
        with self.assertRaises(ValueError):gate.receipt(bad)

    def test_attempt_requires_exact_terminal_receipt_and_current_log_hash(self):
        root=self.root
        start=root/"start.json";terminal=root/"terminal.json"
        a=root/"overlap.log";b=root/"timed.log"
        binary=root/"binary";binary.write_bytes(b"authored binary identity fixture")
        args=types.SimpleNamespace(run_start=start,run_terminal=terminal,
            expected_commit="a"*40,attempt="b"*32,native_binary=binary,
            overlap_log=a,timed_log=b)
        names=["authored_timed_overlap_capture_and_storage_receipt",
               "authored_paced_and_preprogramme_eof_preserve_native_programme_window"]
        binary_seal=gate.sealed_digest(binary,gate.MAX_FILE)
        build={"buildReceiptSha256":"d"*64,"nativeBinarySha256":binary_seal[1],"nativeBinaryIdentity":list(binary_seal[0]),
               "compilerLogSha256":"e"*64,"completedNs":time.time_ns()}
        common={"version":1,"attempt":args.attempt,"commit":args.expected_commit,"tree":"c"*40,
                "nativeBinarySha256":binary_seal[1],"buildReceiptSha256":build["buildReceiptSha256"],
                "ffmpegSha256":self.seal[1]}
        start.write_text(json.dumps({**common,"stage":"started","createdNs":time.time_ns(),"operators":names}))
        self.log(a,names[0]);self.log(b,names[1])
        logs={"overlap":gate.test_log(a,names[0]),"timed":gate.test_log(b,names[1])}
        with self.assertRaises(FileNotFoundError):gate.validate_attempt(args,logs,self.seal)
        bad={**common,"stage":"terminal-success","startSha256":gate.sha(start.read_bytes()),
             "completedNs":time.time_ns(),"logs":{"overlap":{"name":a.name,"sha256":logs["timed"],"exit":0},
             "timed":{"name":b.name,"sha256":logs["timed"],"exit":0}}}
        terminal.write_text(json.dumps(bad))
        with patch.object(gate,"validate_build",return_value=build):
            with self.assertRaises(ValueError):gate.validate_attempt(args,logs,self.seal)
            good={**bad,"artifactAttempt":args.attempt,"artifacts":{"inputs/a/segment_0.ts":{"sha256":"f"*64}},
                  "logs":{"overlap":{"name":a.name,"sha256":logs["overlap"],"exit":0},
                          "timed":{"name":b.name,"sha256":logs["timed"],"exit":0}}}
            terminal.write_text(json.dumps(good))
            with patch.object(gate,"artifact_inventory",return_value=good["artifacts"]):
                self.assertEqual(gate.validate_attempt(args,logs,self.seal)["attempt"],args.attempt)
                for invalid in (False, 0.0):
                    wrong = {**good["logs"]["timed"], "exit": invalid}
                    terminal.write_text(json.dumps({**good, "logs": {**good["logs"], "timed": wrong}}))
                    with self.assertRaisesRegex(ValueError, "stale/mixed native log"):
                        gate.validate_attempt(args, logs, self.seal)
                terminal.write_text(json.dumps(good))
            with patch.object(gate,"artifact_inventory",return_value={"inputs/a/segment_0.ts":{"sha256":"0"*64}}):
                with self.assertRaises(ValueError):gate.validate_attempt(args,logs,self.seal)

    def test_clean_inventory_accepts_two_nul_records_and_checks_later_flags(self):
        source = self.root / "native-source"
        source.mkdir()
        names = ("a", "second file")
        entries = bytearray()
        for name in names:
            data = name.encode()
            (source / name).write_bytes(data)
            oid = gate.hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
            entries.extend(f"100644 blob {oid}\t{name}\0".encode())
        commit, tree = "a"*40, "b"*40
        outputs = {
            ("rev-parse", "HEAD"): commit.encode(),
            ("rev-parse", "HEAD^{tree}"): tree.encode(),
            ("status", "--porcelain=v1", "--untracked-files=all", "--ignored", "-z"): b"",
            ("ls-tree", "-r", "-z", "--full-tree", "HEAD"): bytes(entries),
            ("ls-files", "-v", "-z"): b"H a\0H second file\0",
        }
        with patch.object(gate, "git_read", side_effect=lambda root, *args: outputs[args]):
            result = gate.clean_build_source(source, commit, tree)
            self.assertEqual(result["trackedCount"], 2)
            self.assertEqual(result["trackedInventorySha256"], gate.sha(entries))
            for flag in (b"h", b"S"):
                outputs["ls-files", "-v", "-z"] = b"H a\0" + flag + b" second file\0"
                with self.assertRaisesRegex(ValueError, "hidden flags"):
                    gate.clean_build_source(source, commit, tree)

    def test_atomic_report_round_trips_through_receipt_reader(self):
        path = self.root / "roundtrip.json"
        expected = {"value": "two\nlines", "completed": True}
        gate.atomic_report(path, expected)
        self.assertEqual(gate.receipt(path), (expected, gate.sha(path.read_bytes())))
        self.assertTrue(path.read_bytes().endswith(b"\n"))

    def test_stale_build_receipt_and_cached_compiler_artifact_refused(self):
        source=self.root/"native-source";source.mkdir()
        target=self.root/"native-target";target.mkdir()
        binary=target/"kinora_lib";binary.write_bytes(b"fake test executable")
        log=self.root/"compiler.jsonl";receipt=self.root/"build.json";stderr=self.root/"compiler.stderr";stderr.write_bytes(b"fixture")
        args=types.SimpleNamespace(build_source=source,native_binary=binary,build_log=log,build_receipt=receipt,build_stderr=stderr)
        commit="a"*40;tree="b"*40
        base={"version":1,"stage":"qualified-build-success","commit":"f"*40,"tree":tree,
              "buildAttempt":"d"*32,"exit":0,"startedNs":1,"completedNs":2}
        receipt.write_text(json.dumps(base))
        with self.assertRaises(ValueError):gate.validate_build(args,commit,tree)
        artifact={"reason":"compiler-artifact","executable":str(binary),"target":{"name":"kinora_lib"},
                  "profile":{"test":True},"fresh":True}
        log.write_text(json.dumps(artifact)+"\n"+json.dumps({"reason":"build-finished","success":True})+"\n")
        clean={"trackedInventorySha256":"c"*64,"statusSha256":gate.sha(b""),"trackedCount":10}
        base.update(commit=commit,sourceBefore=clean,sourceAfter=clean,source=str(source),target=str(target),
                    binary=str(binary),command=["cargo","test","--locked","--offline","--no-default-features","--lib","--no-run","--message-format=json","--manifest-path",str(source/"src-tauri/Cargo.toml")],
                    isolatedLoopbackOnly=True,compilerLogSha256=gate.sha(log.read_bytes()),compilerStderrSha256=gate.sha(stderr.read_bytes()))
        receipt.write_text(json.dumps(base))
        with patch.object(gate,"clean_build_source",return_value=clean):
            with self.assertRaisesRegex(ValueError, "no fresh actual compiler test artifact"):
                gate.validate_build(args,commit,tree)
            artifact["fresh"] = False
            log.write_text(json.dumps(artifact)+"\n"+json.dumps({"reason":"build-finished","success":True})+"\n")
            identity, digest = gate.sealed_digest(binary, gate.MAX_FILE)
            base.update(compilerLogSha256=gate.sha(log.read_bytes()),
                        compilerArtifactSha256=gate.sha(json.dumps(artifact,sort_keys=True,separators=(",",":")).encode()),
                        nativeBinaryIdentity=list(identity),nativeBinarySha256=digest)
            receipt.write_text(json.dumps(base))
            self.assertEqual(gate.validate_build(args,commit,tree)["nativeBinarySha256"], digest)

    def test_numeric_timed_receipt_refuses_boolean(self):
        valid={"startTime":10,"endTime":20,"captureStartedAt":9,"captureEndedAt":21,"durationSecs":8,"fileSizeBytes":188}
        self.assertTrue(gate.timed_values(valid))
        valid["durationSecs"]=True
        self.assertFalse(gate.timed_values(valid))

    def test_atomic_report_failure_no_target_and_existing_report_not_overwritten(self):
        target=self.root/"report.json"
        with patch.object(gate,"raw",side_effect=ValueError("incomplete staged report")):
            with self.assertRaises(ValueError):gate.atomic_report(target,{"complete":True})
        self.assertFalse(target.exists())
        self.assertFalse(list(self.root.glob(".dvr-075-*")))
        real_raw=gate.raw
        def post_link_failure(path):
            if path==target:raise ValueError("injected post-link failure")
            return real_raw(path)
        with patch.object(gate,"raw",side_effect=post_link_failure):
            with self.assertRaises(ValueError):gate.atomic_report(target,{"complete":True})
        self.assertFalse(target.exists())
        self.assertFalse(list(self.root.glob(".dvr-075-*")))
        gate.atomic_report(target,{"complete":True})
        old=target.read_bytes()
        with self.assertRaises(ValueError):gate.atomic_report(target,{"complete":False})
        self.assertEqual(target.read_bytes(),old)


if __name__=="__main__":
    unittest.main()
