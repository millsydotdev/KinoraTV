#!/usr/bin/env python3
"""Produce an actual #075 native test build receipt inside the qualified isolated runner.

Requires a dedicated sterile Git checkout of the authorized candidate and a
fresh external target. Existing locked dependency cache only; never installs
tools, downloads resources, uses an existing build output, or opens the app.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time

sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location("dvr075_gate",Path(__file__).with_name("verify-dvr-075-capture-evidence.py"))
gate=importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--expected-commit",required=True)
    parser.add_argument("--cargo-cache",type=Path,required=True)
    parser.add_argument("--timeout-s",type=int,required=True)
    args=parser.parse_args()
    gate.require(os.geteuid()!=0 and socket.if_nameindex()==[(1,"lo")],
                 "qualified non-root loopback namespace required")
    gate.require(60<=args.timeout_s<=1800 and re.fullmatch(r"[a-f0-9]{40}",args.expected_commit),
                 "explicit bounded build admission and exact commit required")
    out=gate.ordinary_directory(args.out)
    source=gate.ordinary_directory(args.source)
    cache=gate.ordinary_directory(args.cargo_cache)
    gate.require(source==out.parent/"native-source" and out.name=="out",
                 "dedicated sterile native source and output roots required")
    target=out.parent/"native-target"
    gate.require(not os.path.lexists(target),"prior native target may not be reused")
    gate.require(not any(os.path.lexists(cache/name) for name in ("config","config.toml")),
                 "unreviewed Cargo-cache configuration refused")
    commit=args.expected_commit
    tree=gate.git_read(source,"rev-parse","HEAD^{tree}").decode().strip()
    before=gate.clean_build_source(source,commit,tree)
    log=out/"rust-test-build.log"
    errors=out/"rust-test-build.stderr.log"
    receipt=out/"rust-test-build-receipt.json"
    checksum=out/"rust-test.sha256"
    gate.require(not any(os.path.lexists(path) for path in (log,errors,receipt,checksum)),
                 "fresh build receipts required")
    target.mkdir(mode=0o700)
    command=["cargo","test","--locked","--offline","--no-default-features","--lib","--no-run","--message-format=json",
             "--manifest-path",str(source/"src-tauri/Cargo.toml")]
    env=dict(os.environ)
    for key in list(env):
        if key.startswith("CARGO_") or key in ("RUSTC","RUSTC_WRAPPER","RUSTC_WORKSPACE_WRAPPER","RUSTFLAGS",
                                               "RUSTDOCFLAGS","RUSTUP_TOOLCHAIN"):
            del env[key]
    env.update(CARGO_TARGET_DIR=str(target),CARGO_HOME=str(cache),CARGO_NET_OFFLINE="true",CARGO_INCREMENTAL="0")
    start=time.time_ns()
    with log.open("xb") as stdout,errors.open("xb") as stderr:
        result=subprocess.run(command,cwd=source,env=env,stdout=stdout,stderr=stderr,timeout=args.timeout_s)
        stdout.flush();stderr.flush();os.fsync(stdout.fileno());os.fsync(stderr.fileno())
    gate.require(result.returncode==0,"actual qualified native build failed")
    after=gate.clean_build_source(source,commit,tree)
    gate.require(before==after,"qualified source changed during native build")
    messages=[json.loads(line,object_pairs_hook=gate.distinct_pairs) for line in gate.raw(log).splitlines() if line.strip()]
    artifacts=[m for m in messages if m.get("reason")=="compiler-artifact" and isinstance(m.get("executable"),str)
               and m.get("target",{}).get("name")=="kinora_lib" and m.get("profile",{}).get("test") is True
               and m.get("fresh") is False]
    finished=[m for m in messages if m.get("reason")=="build-finished"]
    gate.require(len(artifacts)==len(finished)==1 and finished[0].get("success") is True,
                 "fresh actual native unit-test executable not found")
    artifact=artifacts[0]
    binary=Path(artifact["executable"])
    gate.require(binary.is_absolute() and binary.is_relative_to(target),"compiler test output outside allocated target")
    gate.ordinary_directory(binary.parent)
    identity,digest=gate.sealed_digest(binary,1024*1024*1024)
    with checksum.open("x",encoding="utf-8") as stream:
        stream.write(f"{digest}  {binary}\n");stream.flush();os.fsync(stream.fileno())
    data={"version":1,"stage":"qualified-build-success","buildAttempt":os.urandom(16).hex(),
          "exit":result.returncode,"commit":commit,"tree":tree,"source":str(source),"target":str(target),
          "sourceBefore":before,"sourceAfter":after,"command":command,"isolatedLoopbackOnly":True,
          "startedNs":start,"completedNs":time.time_ns(),"binary":str(binary),"nativeBinarySha256":digest,
          "nativeBinaryIdentity":list(identity),"compilerLogSha256":gate.sha(gate.raw(log)),
          "compilerStderrSha256":gate.sha(errors.read_bytes()),"timeoutSeconds":args.timeout_s,
          "compilerArtifactSha256":gate.sha(json.dumps(artifact,sort_keys=True,separators=(",",":")).encode())}
    gate.atomic_report(receipt,data)
    print("PASS: actual clean candidate native test artifact receipt")


if __name__=="__main__":
    main()
