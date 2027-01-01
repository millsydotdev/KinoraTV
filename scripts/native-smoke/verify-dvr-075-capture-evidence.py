#!/usr/bin/env python3
"""Strict post-run receipt gate for the two explicit #075 native operators.

No fixture generation, network, recording deletion, build, or app launch.
Run on a disposable operator's authored media and fresh evidence only.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile

MAX_FILE = 32 * 1024 * 1024
LEAF = re.compile(r"segment_[0-9]+\.ts\Z")
OWNER = re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
TAGS = ("#EXTM3U", "#EXT-X-VERSION:", "#EXT-X-TARGETDURATION:",
        "#EXT-X-MEDIA-SEQUENCE:", "#EXT-X-PLAYLIST-TYPE:",
        "#EXTINF:", "#EXT-X-PROGRAM-DATE-TIME:", "#EXT-X-DISCONTINUITY",
        "#EXT-X-DISCONTINUITY-SEQUENCE:", "#EXT-X-INDEPENDENT-SEGMENTS",
        "#EXT-X-ENDLIST")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def ordinary_directory(path):
    require(path.is_absolute(), "absolute disposable evidence paths required")
    for ancestor in [path, *path.parents]:
        require(stat.S_ISDIR(ancestor.lstat().st_mode), "linked or non-directory evidence root")
    return path


def identity(s):
    return (s.st_dev,s.st_ino,s.st_nlink,s.st_mode,s.st_size,s.st_mtime_ns,s.st_ctime_ns)


def sealed_digest(path, limit):
    before=path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and 0<before.st_size<=limit,
            "unsafe executable/evidence input")
    digest=hashlib.sha256()
    count=0
    with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW),"rb") as stream:
        require(identity(os.fstat(stream.fileno()))==identity(before),"input owner changed")
        while block:=stream.read(1024*1024):
            count+=len(block)
            require(count<=limit,"input byte limit exceeded")
            digest.update(block)
        require(identity(os.fstat(stream.fileno()))==identity(before),"input changed during hash")
    require(count==before.st_size and identity(path.lstat())==identity(before),"input name changed")
    return identity(before),digest.hexdigest()


def raw(path):
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
            and 0 < before.st_size <= MAX_FILE, "unsafe evidence file")
    # Access time may change after reading, so compare physical owner, byte
    # count and write/change timestamps rather than access time.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        opened = os.fstat(stream.fileno())
        require(identity(opened) == identity(before), "evidence file changed before read")
        data = stream.read(MAX_FILE + 1)
        after = os.fstat(stream.fileno())
    require(identity(before) == identity(after) == identity(path.lstat())
            and len(data) == before.st_size, "evidence file changed while reading")
    return data


def sha(data):
    return hashlib.sha256(data).hexdigest()


def whole(value,minimum=0):
    return type(value) is int and value>=minimum


def artifact_inventory(out):
    result={}
    out=ordinary_directory(out)
    for name in ("inputs","overlap","timed"):
        root=ordinary_directory(out/name)
        for current,dirs,files in os.walk(root,followlinks=False):
            folder=ordinary_directory(Path(current))
            key=str(folder.relative_to(out))
            require(key not in result and len(result)<128,"unexpected artifact directory inventory")
            result[key]={"kind":"directory","bytes":0,"sha256":None,"identity":list(identity(folder.lstat()))}
            for leaf in dirs:ordinary_directory(folder/leaf)
            for leaf in files:
                path=folder/leaf
                value=raw(path)
                key=str(path.relative_to(out))
                require(key not in result and len(result)<128,"unexpected artifact inventory size")
                result[key]={"kind":"file","sha256":sha(value),"bytes":len(value),"identity":list(identity(path.lstat()))}
    require(sum(row["bytes"] for row in result.values())<=512*1024*1024,"artifact inventory exceeds bounded bytes")
    return result


def git_read(source,*arguments):
    environment=dict(os.environ,GIT_CONFIG_NOSYSTEM="1",GIT_CONFIG_GLOBAL="/dev/null",GIT_OPTIONAL_LOCKS="0")
    for key in list(environment):
        if key.startswith("GIT_") and key not in {"GIT_CONFIG_NOSYSTEM","GIT_CONFIG_GLOBAL","GIT_OPTIONAL_LOCKS"}:del environment[key]
    result=subprocess.run(["git","-C",str(source),"-c","core.fsmonitor=false","-c","core.untrackedCache=false",*arguments],
                          check=True,timeout=10,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=environment)
    return result.stdout


def clean_build_source(source,commit,tree):
    ordinary_directory(source)
    require(git_read(source,"rev-parse","HEAD").decode().strip()==commit
            and git_read(source,"rev-parse","HEAD^{tree}").decode().strip()==tree,"wrong qualified build checkout")
    status=git_read(source,"status","--porcelain=v1","--untracked-files=all","--ignored","-z")
    require(status==b"","qualified source has tracked/untracked/ignored changes")
    flags=git_read(source,"ls-files","-v","-z").split(b"\0")
    require(all(item.startswith(b"H ") for item in flags if item),"qualified tracked source has hidden flags")
    tree_entries=git_read(source,"ls-tree","-r","-z","--full-tree","HEAD")
    entries=[item for item in tree_entries.split(b"\0") if item]
    require(len(entries)==len([item for item in flags if item]),"tracked tree/index inventory differs")
    total=0
    for entry in entries:
        metadata,relative=entry.split(b"\t",1)
        mode,kind,oid=metadata.split(b" ")
        name=relative.decode("utf-8")
        path=source/name
        require(kind==b"blob" and mode in (b"100644",b"100755") and not Path(name).is_absolute()
                and ".." not in Path(name).parts and source in path.parents,"unsupported qualified source entry")
        for parent in path.parents:
            if parent==source:break
            require(stat.S_ISDIR(parent.lstat().st_mode),"linked qualified source ancestor")
        metadata=path.lstat()
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_nlink==1 and bool(metadata.st_mode&stat.S_IXUSR)==(mode==b"100755"),"wrong qualified source mode")
        require(metadata.st_size<=512*1024*1024,"qualified source blob too large")
        digest=hashlib.sha1(b"blob "+str(metadata.st_size).encode()+b"\0")
        count=0
        with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW),"rb") as stream:
            require(identity(os.fstat(stream.fileno()))==identity(metadata),"qualified source changed before blob read")
            while block:=stream.read(1024*1024):
                count+=len(block);digest.update(block)
            require(identity(os.fstat(stream.fileno()))==identity(metadata),"qualified source changed during blob read")
        require(count==metadata.st_size and identity(path.lstat())==identity(metadata)
                and digest.hexdigest().encode()==oid,"qualified source bytes differ from Git blob")
        total+=count
    require(git_read(source,"status","--porcelain=v1","--untracked-files=all","--ignored","-z")==b"",
            "qualified source changed during inventory")
    return {"trackedInventorySha256":sha(tree_entries),"statusSha256":sha(status),"trackedCount":len(entries),"trackedBytes":total}


def distinct_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate receipt key")
        result[key] = value
    return result


def receipt(path):
    data = raw(path)
    return json.loads(data, object_pairs_hook=distinct_pairs), sha(data)


def inventory(directory, names):
    ordinary_directory(directory)
    require({p.name for p in directory.iterdir()} == set(names),
            "missing or unexpected evidence payload")


def checked_manifest(directory, extra=()):
    ordinary_directory(directory)
    data = raw(directory / "playlist.m3u8")
    lines = data.decode("utf-8").splitlines()
    require(lines[0] == "#EXTM3U" and lines[-1] == "#EXT-X-ENDLIST"
            and lines.count("#EXT-X-ENDLIST") == 1, "not a finite HLS receipt")
    names = []
    for line in lines:
        if not line:
            continue
        if line.startswith("#"):
            require(any(line == tag if not tag.endswith(":") else line.startswith(tag)
                        for tag in TAGS) and "URI=" not in line, "unsupported manifest directive")
            continue
        require(LEAF.fullmatch(line) and line not in names, "unsafe or duplicate media leaf")
        names.append(line)
    require(3 <= len(names) <= 10, "unexpected authored segment count")
    inventory(directory, ["playlist.m3u8", *names, *extra])
    files = {"playlist.m3u8": data}
    for name in names:
        files[name] = raw(directory / name)
        require(len(files[name]) >= 188 and files[name][0] == 0x47, "not MPEG-TS")
    return names, files


def capture_seal(directory,names):
    paths=[directory,*[directory/name for name in names]]
    return {str(path):identity(path.lstat()) for path in paths}


def sealed_replay(ffmpeg,ffmpeg_seal,directory,extra=()):
    ordinary_directory(directory)
    initial_names={p.name for p in directory.iterdir()}
    before=capture_seal(directory,sorted(initial_names))
    names,files=checked_manifest(directory,extra)
    require(capture_seal(directory,sorted(initial_names))==before,"capture identity changed before decoding")
    require(sealed_digest(ffmpeg,MAX_FILE)==ffmpeg_seal,"FFmpeg executable changed before decoding")
    frames=replay(ffmpeg,directory)
    require(sealed_digest(ffmpeg,MAX_FILE)==ffmpeg_seal,"FFmpeg executable changed during decoding")
    after_names,after_files=checked_manifest(directory,extra)
    require(names==after_names and files==after_files and capture_seal(directory,sorted(initial_names))==before,
            "capture identity or bytes changed during decoding")
    return names,files,frames,before


def replay(ffmpeg, directory):
    command = [str(ffmpeg), "-xerror", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
               "-threads", "1", "-filter_threads", "1", "-i", str(directory / "playlist.m3u8"),
               "-map", "0:v:0", "-an", "-threads", "1", "-f", "framemd5", "-"]
    result = subprocess.run(command, check=True, timeout=18,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    lines = result.stdout.decode("ascii").splitlines()
    hashes = []
    for line in lines:
        if line.startswith("#") or not line.strip():
            continue
        fields = [x.strip() for x in line.split(",")]
        require(len(fields) == 6 and re.fullmatch(r"[0-9a-f]{32}", fields[-1]),
                "invalid decoded frame receipt")
        hashes.append(fields[-1])
    require(len(hashes) > 0, "no decoded video frames")
    return hashes


def test_log(path, name):
    data = raw(path)
    text = data.decode("utf-8")
    require(len(re.findall(r"^running 1 test\s*$",text,re.M))==1
            and len(re.findall(r"^test [^\n]+ \.\.\. (?:ok|FAILED|ignored)\s*$",text,re.M))==1
            and len(re.findall(r"^test dvr::tests::" + re.escape(name) + r" \.\.\. ok\s*$", text, re.M)) == 1
            and len(re.findall(r"^test result:",text,re.M))==1
            and re.search(r"^test result: ok\. 1 passed; 0 failed; 0 ignored;", text, re.M)
            and "test result: FAILED" not in text, "native operator terminal success missing or mixed")
    return sha(data)


def check_capture(ffmpeg, ffmpeg_seal, directory, source, source_names, source_files, source_frames, extra=()):
    names, files, frames, seal = sealed_replay(ffmpeg,ffmpeg_seal,directory,extra)
    require(len(names) == len(source_names), "segment inventory count differs")
    for saved, original in zip(names, source_names):
        require(files[saved] == source_files[original], "native saved segment/order does not match authored bytes")
    require(frames == source_frames, "native saved replay does not match authored decoded frames")
    return {"files": {name: {"sha256": sha(data), "bytes": len(data)}
                      for name, data in files.items()},
            "segmentCount": len(names), "segmentNames": names, "decodedFrameCount": len(frames),
            "decodedFrameSequenceSha256": sha(("\n".join(frames)+"\n").encode()),
            "frameDigest": sha("".join(frames).encode())},seal


def timed_values(row):
    keys=("startTime","endTime","captureStartedAt","captureEndedAt","durationSecs","fileSizeBytes")
    return all(whole(row[key],1) for key in keys) and row["startTime"]<row["endTime"] \
        and row["captureStartedAt"]<=row["captureEndedAt"]


def typed(row):
    return timed_values(row) and row["status"] == "failed" and row["partialReason"] == "source_ended_early" \
        and row["scheduledCapture"] is True and row["durationSecs"] > 0 \
        and row["fileSizeBytes"] > 0 and row["captureEndedAt"] < row["endTime"]


def validate_build(args,expected_commit,expected_tree):
    build,digest=receipt(args.build_receipt)
    require(type(build["version"]) is int and build["version"]==1 and build["stage"]=="qualified-build-success" and build["commit"]==expected_commit
            and build["tree"]==expected_tree and re.fullmatch(r"[a-f0-9]{32}",build["buildAttempt"])
            and whole(build["exit"]) and build["exit"]==0 and whole(build["startedNs"],1) and whole(build["completedNs"],build["startedNs"]),
            "missing/stale qualified build identity receipt")
    current=clean_build_source(args.build_source,expected_commit,expected_tree)
    require(build["sourceBefore"]==build["sourceAfter"]==current,"wrong clean qualified build source inventory")
    require(build["source"]==str(args.build_source) and build["target"]==str(args.build_source.parent/"native-target")
            and args.native_binary.is_relative_to(Path(build["target"])) and build["binary"]==str(args.native_binary),
            "qualified compiler output path mismatch")
    expected=["cargo","test","--locked","--offline","--no-default-features","--lib","--no-run","--message-format=json",
              "--manifest-path",str(args.build_source/"src-tauri/Cargo.toml")]
    require(build["command"]==expected and build["isolatedLoopbackOnly"] is True,"wrong actual qualified build command")
    log=raw(args.build_log)
    err_meta=args.build_stderr.lstat()
    require(stat.S_ISREG(err_meta.st_mode) and err_meta.st_nlink==1,"unsafe compiler diagnostics")
    stderr=raw(args.build_stderr) if err_meta.st_size else b""
    require(sha(log)==build["compilerLogSha256"] and sha(stderr)==build["compilerStderrSha256"],"qualified compiler log changed")
    messages=[json.loads(line,object_pairs_hook=distinct_pairs) for line in log.splitlines() if line.strip()]
    artifacts=[m for m in messages if m.get("reason")=="compiler-artifact" and m.get("executable")==str(args.native_binary)
               and m.get("target",{}).get("name")=="kinora_lib" and m.get("profile",{}).get("test") is True and m.get("fresh") is False]
    finished=[m for m in messages if m.get("reason")=="build-finished"]
    require(len(artifacts)==len(finished)==1 and finished[0].get("success") is True
            and sha(json.dumps(artifacts[0],sort_keys=True,separators=(",",":" )).encode())==build["compilerArtifactSha256"],
            "no fresh actual compiler test artifact")
    seal=sealed_digest(args.native_binary,1024*1024*1024)
    require(seal[1]==build["nativeBinarySha256"] and list(seal[0])==build["nativeBinaryIdentity"],"native binary owner/build digest differs")
    return {"buildReceiptSha256":digest,"compilerLogSha256":sha(log),"buildAttempt":build["buildAttempt"],
            "nativeBinarySha256":seal[1],"nativeBinaryIdentity":list(seal[0]),"completedNs":build["completedNs"]}


def validate_attempt(args,logs,ffmpeg_seal):
    start,start_sha=receipt(args.run_start)
    terminal,terminal_sha=receipt(args.run_terminal)
    require(re.fullmatch(r"[a-f0-9]{40}",args.expected_commit) and re.fullmatch(r"[a-f0-9]{32}",args.attempt),
            "exact expected commit and attempt required")
    require(type(start["version"]) is int and type(terminal["version"]) is int and start["version"]==terminal["version"]==1 and start["stage"]=="started" and terminal["stage"]=="terminal-success"
            and start["attempt"]==terminal["attempt"]==args.attempt
            and start["commit"]==terminal["commit"]==args.expected_commit
            and re.fullmatch(r"[a-f0-9]{40}",start["tree"]) and terminal["tree"]==start["tree"]
            and terminal["startSha256"]==start_sha,"wrong or incomplete native run authority")
    build=validate_build(args,args.expected_commit,start["tree"])
    binary_sha=build["nativeBinarySha256"]
    require(start["buildReceiptSha256"]==terminal["buildReceiptSha256"]==build["buildReceiptSha256"]
            and build["completedNs"]<=start["createdNs"]
            and start["nativeBinarySha256"]==terminal["nativeBinarySha256"]==binary_sha
            and start["ffmpegSha256"]==terminal["ffmpegSha256"]==ffmpeg_seal[1],"wrong native or FFmpeg executable")
    require(start["operators"]==["authored_timed_overlap_capture_and_storage_receipt","authored_paced_and_preprogramme_eof_preserve_native_programme_window"]
            and whole(start["createdNs"],1) and whole(terminal["completedNs"],start["createdNs"]),"wrong operator identity or chronology")
    require(set(terminal["logs"])=={"overlap","timed"},"wrong terminal log inventory")
    required={"overlap":args.overlap_log,"timed":args.timed_log}
    for role,path in required.items():
        recorded=terminal["logs"][role]
        require(whole(recorded["exit"]) and recorded=={"name":path.name,"sha256":logs[role],"exit":0}
                and start["createdNs"]<=path.stat().st_mtime_ns<=terminal["completedNs"],"stale/mixed native log")
    require(identity(args.overlap_log.lstat())[:2]!=identity(args.timed_log.lstat())[:2],"same physical log reused")
    artifact_root=args.run_terminal.parent
    manifest=artifact_inventory(artifact_root)
    require(terminal["artifactAttempt"]==args.attempt and terminal["artifacts"]==manifest,"stale/mixed terminal capture exports")
    return {"attempt":args.attempt,"commit":args.expected_commit,"tree":start["tree"],
            "nativeBinarySha256":binary_sha,"nativeBinaryIdentity":build["nativeBinaryIdentity"],
            "buildReceiptSha256":build["buildReceiptSha256"],"buildCompilerLogSha256":build["compilerLogSha256"],
            "ffmpegSha256":ffmpeg_seal[1],"artifactInventorySha256":sha(json.dumps(manifest,sort_keys=True,separators=(",",":" )).encode()),
            "startSha256":start_sha,"terminalSha256":terminal_sha}


def atomic_report(path,value):
    data=(json.dumps(value,indent=2,sort_keys=True)+"\n").encode()
    require(not os.path.lexists(path),"report already exists")
    fd,temp=tempfile.mkstemp(prefix=".dvr-075-",dir=path.parent)
    published=None
    try:
        with os.fdopen(fd,"wb") as stream:
            stream.write(data);stream.flush();os.fsync(stream.fileno())
        require(raw(Path(temp))==data,"incomplete report staging")
        owner=os.lstat(temp)
        os.link(temp,path,follow_symlinks=False)
        published=(owner.st_dev,owner.st_ino)
        os.unlink(temp)
        require(raw(path)==data,"report publication readback differs")
        directory=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(directory)
        finally:os.close(directory)
    except BaseException:
        if published is not None:
            try:
                named=path.lstat()
                # Roll back only our exact newly linked inode, never a successor.
                if (named.st_dev,named.st_ino)==published:os.unlink(path)
            except FileNotFoundError:pass
        raise
    finally:
        if os.path.lexists(temp):os.unlink(temp)


def main():
    require(hasattr(os,"O_NOFOLLOW"),"qualified Linux evidence operator required")
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("authored", "overlap", "timed", "overlap-log", "timed-log", "ffmpeg", "output","run-start","run-terminal","native-binary","build-source","build-receipt","build-log","build-stderr"):
        parser.add_argument("--"+name, type=Path, required=True)
    parser.add_argument("--decoded-output",type=Path,required=True)
    parser.add_argument("--expected-commit",required=True)
    parser.add_argument("--attempt",required=True)
    args = parser.parse_args()
    roots = [ordinary_directory(x) for x in (args.authored, args.overlap, args.timed)]
    inventory(args.authored,["a","b"])
    out=ordinary_directory(args.authored.parent)
    expected_paths={"inputs":args.authored,"overlap":args.overlap,"timed":args.timed,
                    "overlap-native.log":args.overlap_log,"timed-native.log":args.timed_log,
                    "capture-run-start.json":args.run_start,"capture-run-terminal.json":args.run_terminal,
                    "rust-test-build-receipt.json":args.build_receipt,"rust-test-build.log":args.build_log,
                    "rust-test-build.stderr.log":args.build_stderr,
                    "capture-review.json":args.output,"decoded.json":args.decoded_output}
    require(all(path==out/name for name,path in expected_paths.items()),"disjoint exact current attempt roots/logs required")
    require(len(set(roots)) == 3 and not any(a in b.parents for a in roots for b in roots if a != b),
            "fixture and native exports must be distinct")
    require(args.output != args.decoded_output,"aggregate and compatible replay reports must differ")
    for report_path in (args.output,args.decoded_output):
        ordinary_directory(report_path.parent)
        require(not os.path.lexists(report_path) and not any(root in report_path.parents for root in roots),
                "report must be a new file outside capture roots")
    ffmpeg = args.ffmpeg
    require(ffmpeg.is_absolute() and stat.S_ISREG(ffmpeg.lstat().st_mode)
            and os.access(ffmpeg, os.X_OK), "explicit ordinary ffmpeg executable required")
    ffmpeg_seal=sealed_digest(ffmpeg,MAX_FILE)
    logs = {
        "overlap": test_log(args.overlap_log, "authored_timed_overlap_capture_and_storage_receipt"),
        "timed": test_log(args.timed_log, "authored_paced_and_preprogramme_eof_preserve_native_programme_window"),
    }
    authority=validate_attempt(args,logs,ffmpeg_seal)
    sources = {}
    for family in ("a", "b"):
        folder = args.authored / family
        names, files, frames, seal = sealed_replay(ffmpeg,ffmpeg_seal,folder)
        require(len(names)==4 and sum(line.startswith(b"#EXTINF:2.000000") for line in files["playlist.m3u8"].splitlines())==4,
                "historical authored four two-second segment fixture mismatch")
        require(len(frames)==96,"historical authored 96-frame source mismatch")
        sources[family] = (folder, names, files, frames,seal)
    require(sources["a"][3] != sources["b"][3], "authored channel families not distinct")
    overlap, overlap_sha = receipt(args.overlap / "receipt.json")
    require(overlap["kind"] == "headless-native-dvr-authored-overlap", "wrong overlap receipt")
    for flag in ("paddedOverlap", "concurrentManifestBarrier", "coldReloadExact",
                 "metadataWriteRefusedWithoutMutation", "typedPartialQuotaRetained",
                 "typedPartialRetentionRetained", "coldServedBytesExact"):
        require(overlap[flag] is True, "missing overlap gate: "+flag)
    require(overlap["rawProgrammeGapSecs"] > 0 and overlap["transientNativeRetryCount"] >= 2
            and overlap["quotaDeletedCount"] == overlap["retentionDeletedCount"] == 0,
            "overlap timing/retry/partial retention mismatch")
    captures = overlap["captures"]
    ids = [c["id"] for c in captures]
    require(len(ids) == 3 and len(set(ids)) == 3 and all(OWNER.fullmatch(x) for x in ids)
            and [c["family"] for c in captures] == ["a", "b", "b"], "wrong overlap capture identities")
    inventory(args.overlap, ["receipt.json", *ids])
    quota = {row["id"]:row for row in overlap["quota"]}
    retained = {row["id"]:row for row in overlap["retained"]}
    require(len(quota) == len(overlap["quota"]) and len(retained) == len(overlap["retained"])
            and quota.keys() == retained.keys(), "typed retention changed row identities")
    q = overlap["storageStages"]["quota"]
    r = overlap["storageStages"]["retained"]
    require(q["storage"]["usedByRecordingsBytes"] > q["config"]["maxStorageBytes"] > 0
            and r["storage"]["usedByRecordingsBytes"] == q["storage"]["usedByRecordingsBytes"]
            and r["config"]["maxStorageBytes"] == 0 and r["config"]["retentionDays"] == 1,
            "actual over-quota / retention receipt missing")
    result = {}
    capture_seals={}
    for capture in captures:
        identity = capture["id"]
        require(typed(quota[identity]) and typed(retained[identity])
                and quota[identity]["fileSizeBytes"] == retained[identity]["fileSizeBytes"] == capture["fileSizeBytes"],
                "typed partial loss, changed bytes, or false completion")
        item,seal = check_capture(ffmpeg, ffmpeg_seal, args.overlap / identity, *sources[capture["family"]][:4])
        capture_seals[args.overlap/identity]=seal
        stated = {f["name"]:{"sha256":f["sha256"],"bytes":f["bytes"]} for f in capture["files"]}
        segments=[f for f in capture["files"] if f["name"]!="playlist.m3u8"]
        require([f["name"] for f in segments]==item["segmentNames"]
                and [f["authoredSource"] for f in segments]==sources[capture["family"]][1]
                and len(stated)==len(capture["files"]) and stated==item["files"]
                and sum(f["bytes"] for f in stated.values())==capture["fileSizeBytes"],
                "overlap export digest/bytes inventory mismatch")
        item["family"]=capture["family"]
        result["overlap/"+identity] = item
    require([quota[x]["isProtected"] for x in ids] == [True,False,True]
            and [retained[x]["isProtected"] for x in ids] == [False,False,True]
            and quota[ids[0]]["captureEndedAt"]-retained[ids[0]]["captureEndedAt"] == 2*86400,
            "wrong typed partial protection/age evidence")
    cases = ("paced", "paced-retention", "early")
    inventory(args.timed, [*cases,"cleanup-receipt.json"])
    timed = {}
    timed_shas = {}
    for case in cases:
        folder = args.timed / case
        case_receipt, timed_shas[case] = receipt(folder / "receipt.json")
        actual = case_receipt["actual"]
        planned = case_receipt["planned"]
        require(timed_values(actual) and whole(planned["startTime"],1) and whole(planned["endTime"],planned["startTime"]+1)
                and case_receipt["case"] == case and actual["id"] == planned["id"]
                and OWNER.fullmatch(actual["id"]) and actual["scheduledCapture"] is True
                and actual["startTime"] == planned["startTime"] and actual["endTime"] == planned["endTime"],
                "timed exact owner/plan mismatch")
        if case == "early":
            require(typed(actual) and actual["captureEndedAt"] < planned["startTime"], "early typed capture mismatch")
        else:
            require(actual["status"] == "completed" and actual["partialReason"] is None
                    and actual["captureStartedAt"]<=planned["startTime"] and actual["captureEndedAt"] >= planned["endTime"], "completed coverage missing")
        item,seal = check_capture(ffmpeg, ffmpeg_seal, folder, *sources["a"][:4], extra=("receipt.json",))
        capture_seals[folder]=seal
        require(case_receipt["manifest"]["status"]==200 and case_receipt["manifest"]["mime"]=="application/vnd.apple.mpegurl"
                and case_receipt["manifest"]["bytes"]==item["files"]["playlist.m3u8"]["bytes"]
                and sum(f["bytes"] for f in item["files"].values())==actual["fileSizeBytes"],
                "timed manifest or stored byte total mismatch")
        entries=case_receipt["segments"]
        require([s["savedName"] for s in entries]==item["segmentNames"]
                and [s["sourceName"] for s in entries]==sources["a"][1]
                and all(s["status"]==200 and s["mime"]=="video/mp2t"
                        and s["bytes"]==item["files"][s["savedName"]]["bytes"] for s in entries),
                "timed segment receipt mismatch")
        timed[case]=actual
        item["family"]="a"
        result["timed/"+case]=item
    require(len({r["id"] for r in timed.values()})==3, "timed owners not distinct")
    cleanup, cleanup_sha=receipt(args.timed/"cleanup-receipt.json")
    require(cleanup["kind"]=="native-completed-quota-and-retention"
            and cleanup["quotaDeleted"]==timed["paced"]["id"]
            and cleanup["retentionDeleted"]==timed["paced-retention"]["id"]
            and cleanup["retainedTypedPartial"]==timed["early"]["id"]
            and cleanup["quotaDeletedCount"]==cleanup["retentionDeletedCount"]==1
            and cleanup["rowsAfterQuota"]==2 and cleanup["rowsAfterColdRetention"]==1
            and cleanup["beforeBytes"]==sum(x["fileSizeBytes"] for x in timed.values())
            and cleanup["retainedBytes"]==timed["early"]["fileSizeBytes"]
            and cleanup["authoredRetentionAgeDays"]==2, "completed cleanup receipt mismatch")
    for flag in ("coldServedBytesExact","protectedCompletedBytesExactAfterQuota",
                 "exactDeletedPathsAndParentNotFound","coldDeletedServeRefused"):
        require(cleanup[flag] is True,"missing cleanup gate: "+flag)
    require(len(result)==6, "exact six native media exports required")
    exported_overlap=sum(c["fileSizeBytes"] for c in captures)
    extra=overlap["nonMediaRows"]
    require({x["id"] for x in extra}==set(quota)-set(ids) and len(extra)==len(set(quota)-set(ids))
            and all(whole(x["bytes"]) and x["bytes"]==quota[x["id"]]["fileSizeBytes"]==retained[x["id"]]["fileSizeBytes"]
                    and whole(quota[x["id"]]["durationSecs"]) and quota[x["id"]]["durationSecs"]==0 for x in extra),
            "non-media physical byte accounting differs")
    total=exported_overlap+sum(x["bytes"] for x in extra)
    require(total==overlap["verifiedPhysicalBytes"]==overlap["verifiedAfterQuotaBytes"]==overlap["verifiedAfterRetentionBytes"]
            ==q["storage"]["usedByRecordingsBytes"]==r["storage"]["usedByRecordingsBytes"],"typed physical retained byte sum differs")
    require(cleanup["verifiedAfterQuotaBytes"]==timed["paced-retention"]["fileSizeBytes"]+timed["early"]["fileSizeBytes"]
            and cleanup["verifiedRetainedBytes"]==cleanup["retainedBytes"]==timed["early"]["fileSizeBytes"],"completed physical retained byte sum differs")
    report={"kind":"dvr-075-capture-evidence","classification":"actual authored offline native capture evidence; no installed/physical claim",
            "runAuthority":authority,"logsSha256":logs,"overlapReceiptSha256":overlap_sha,
            "timedReceiptsSha256":timed_shas,"cleanupReceiptSha256":cleanup_sha,
            "sourceMedia":{family:{name:sha(data) for name,data in source[2].items()}
                           for family,source in sources.items()},
            "captures":result}
    compatible=[{"path":path+"/playlist.m3u8","family":item["family"],"frames":item["decodedFrameCount"],
                 "playlistSha256":item["files"]["playlist.m3u8"]["sha256"],"frameDigest":item["frameDigest"]}
                for path,item in sorted(result.items())]
    # Revalidate all source files and executables/log authority after replay;
    # a partial companion report can never masquerade as terminal aggregate.
    for family,source in sources.items():
        names,files=checked_manifest(source[0])
        require(names==source[1] and files==source[2]
                and capture_seal(source[0],sorted(p.name for p in source[0].iterdir()))==source[4],
                "authored source changed after decoding")
    for folder,seal in capture_seals.items():
        require(capture_seal(folder,sorted(p.name for p in folder.iterdir()))==seal,"native export changed after replay")
        extra=("receipt.json",) if folder.parent==args.timed else ()
        names,files=checked_manifest(folder,extra)
        key=("timed/" if extra else "overlap/")+folder.name
        require({name:{"sha256":sha(data),"bytes":len(data)} for name,data in files.items()}==result[key]["files"],
                "native export bytes changed after replay")
    require(receipt(args.overlap/"receipt.json")[1]==overlap_sha
            and receipt(args.timed/"cleanup-receipt.json")[1]==cleanup_sha
            and all(receipt(args.timed/case/"receipt.json")[1]==timed_shas[case] for case in cases),
            "native capture receipts changed during replay")
    require(sealed_digest(ffmpeg,MAX_FILE)==ffmpeg_seal,"FFmpeg executable changed after replay")
    final_logs={"overlap":test_log(args.overlap_log,"authored_timed_overlap_capture_and_storage_receipt"),
                "timed":test_log(args.timed_log,"authored_paced_and_preprogramme_eof_preserve_native_programme_window")}
    require(final_logs==logs and validate_attempt(args,final_logs,ffmpeg_seal)==authority,"run receipt changed during replay")
    atomic_report(args.decoded_output,compatible)
    atomic_report(args.output,report)
    print("PASS: six exact native exports, decoded replay, typed retention and completed cleanup")


if __name__ == "__main__":
    main()
