#!/usr/bin/env python3
"""Measure the exact all-ABI APK bytes before cryptographic verification.
No extraction, signing or limit changes. CI output distinguishes the APK file
size from outer artifact ZIP compression and attributes the native payload.
"""
import json
from pathlib import Path
import re
import sys
import zipfile

MAX_APK = 700 * 1024 * 1024
if len(sys.argv) != 2:
    raise SystemExit("Expected one actual APK path")
apk = Path(sys.argv[1])
size = apk.stat().st_size
abis = {}
with zipfile.ZipFile(apk) as archive:
    names = set()
    for entry in archive.infolist():
        if entry.filename in names:
            raise SystemExit("Duplicate ZIP member in actual APK")
        names.add(entry.filename)
        match = re.fullmatch(r"lib/([^/]+)/[^/]+\.so", entry.filename)
        if match:
            abi = match.group(1)
            row = abis.setdefault(abi, {"files": 0, "compressedBytes": 0, "uncompressedBytes": 0})
            row["files"] += 1
            row["compressedBytes"] += entry.compress_size
            row["uncompressedBytes"] += entry.file_size
print(json.dumps({"apk": apk.name, "rawApkBytes": size, "updaterMaxBytes": MAX_APK, "nativeAbiPayload": abis}, sort_keys=True))
if size < 1 or size > MAX_APK:
    raise SystemExit(f"Wrong APK size: {size} bytes; allowed 1..{MAX_APK}")
if set(abis) != {"arm64-v8a", "armeabi-v7a", "x86", "x86_64"}:
    raise SystemExit("Expected the actual TV universal APK's four native ABIs")
