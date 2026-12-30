#!/usr/bin/env python3
"""Capture the upstream hosted compact specimen after exact demo-source verification.

The page is read-only. Non-upstream network requests are blocked. This entrypoint
records actual range input, canvas paint readiness, and screenshot-byte hashes; it
never promotes a browser capture to a parity result.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

UPSTREAM_COMMIT = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
UPSTREAM_DEMO_BLOB = "9777db9624d234347f968e15dafd26ceca083080"
UPSTREAM_DEMO_SHA256 = "86847838b67b0d3af770e28737284a61cce90dd5d5cb207a7b3ec270d9dc09ff"
UPSTREAM_URL = "https://liquidglass.onemorethink.dev/docs/slide-to-confirm"


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def canonical_code(text: str) -> bytes:
    return (text.replace("\r\n", "\n").rstrip() + "\n").encode("utf-8")


def exact_upstream_route(url: str) -> bool:
    parsed = urlsplit(url)
    return (parsed.scheme == "https" and parsed.hostname == "liquidglass.onemorethink.dev" and
            parsed.path == "/docs/slide-to-confirm" and not parsed.query and not parsed.fragment)


def same_origin(url: str) -> bool:
    parsed, expected = urlsplit(url), urlsplit(UPSTREAM_URL)
    return (parsed.scheme, parsed.hostname, parsed.port) == (expected.scheme, expected.hostname, expected.port)


def optical_readiness(has_canvas: bool, width: int, height: int, drawn_marker: bool, alpha_pixels: int) -> tuple[bool, str]:
    if has_canvas and width > 0 and height > 0 and drawn_marker and alpha_pixels > 0:
        return True, "canvas-painted"
    if not has_canvas or width == 0 or height == 0:
        return False, "flat-fallback-or-no-canvas"
    return False, "canvas-not-proven-painted"


def trusted_range_keys(events: list[dict]) -> bool:
    keys = {item.get("key") for item in events}
    return {"ArrowRight", "Home", "End"}.issubset(keys) and bool(events) and all(
        item.get("trusted") is True and item.get("rangeTarget") is True for item in events
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("slide-to-confirm-hosted-reference"))
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as error:
        raise SystemExit("Playwright is unavailable; run only in the designated capture environment.") from error

    report = {
        "entrypoint": "slide-to-confirm-hosted-reference-capture-v1",
        "upstreamUrl": UPSTREAM_URL,
        "upstreamCommit": UPSTREAM_COMMIT,
        "upstreamDemoBlob": UPSTREAM_DEMO_BLOB,
        "upstreamDemoSha256": UPSTREAM_DEMO_SHA256,
        "pinnedDemoVerified": False,
        "componentDeploymentCommitVerified": False,
        "parityQualified": False,
        "captures": {},
        "trustedInput": [],
        "externalRequestsBlocked": [],
    }
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, chromium_sandbox=True, timeout=25000)
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, device_scale_factor=1)

        def guard(route):
            if same_origin(route.request.url):
                route.continue_()
            else:
                report["externalRequestsBlocked"].append(route.request.url)
                route.abort()

        page.route("**/*", guard)
        page.goto(UPSTREAM_URL, wait_until="networkidle", timeout=25000)
        if not exact_upstream_route(page.url):
            raise AssertionError("official docs redirected away from the pinned slide-to-confirm route")
        code_blocks = page.locator("pre code").all_inner_texts()
        matches = [text for text in code_blocks if sha256_bytes(canonical_code(text)) == UPSTREAM_DEMO_SHA256]
        if len(matches) != 1:
            raise AssertionError(f"hosted page did not expose exactly one byte-matching pinned compact demo (matches={len(matches)})")
        report["pinnedDemoVerified"] = True

        slider = page.get_by_role("slider", name="Send", exact=True)
        if slider.count() != 1:
            raise AssertionError("expected one hosted compact-demo range with the accessible name Send")
        host = slider.locator("xpath=ancestor::*[@data-glass-host][1]")
        if host.count() != 1:
            raise AssertionError("the pinned demo's glass host is missing or ambiguous")
        host_handle = host.element_handle()
        if host_handle is None:
            raise AssertionError("hosted glass host was detached before capture")
        page.evaluate("""() => {
          window.__hostedSlideKeys = [];
          document.addEventListener('keydown', e => {
            if (e.target instanceof HTMLInputElement && e.target.type === 'range')
              window.__hostedSlideKeys.push({key:e.key, trusted:e.isTrusted, rangeTarget:true});
          }, true);
        }""")
        slider.focus()

        def capture(name: str) -> dict:
            paint = host.evaluate("""root => {
              const canvas = root.querySelector('canvas');
              let alphaPixels = 0, unreadable = false;
              if (canvas && canvas.width > 0 && canvas.height > 0) {
                try {
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) alphaPixels++;
                  } else unreadable = true;
                } catch { unreadable = true; }
              }
              const rect = root.getBoundingClientRect();
              return {state:root.getAttribute('data-state'), rect:{left:rect.left,top:rect.top,width:rect.width,height:rect.height},
                canvasPresent:!!canvas, canvasWidth:canvas?.width||0, canvasHeight:canvas?.height||0,
                drawnMarker:root.hasAttribute('data-glass-moving'), alphaPixels, unreadable};
            }""")
            ready, readiness = optical_readiness(paint["canvasPresent"], paint["canvasWidth"], paint["canvasHeight"],
                                                 paint["drawnMarker"], paint["alphaPixels"])
            pixels = host.screenshot(path=str(output / f"{name}.png"), animations="allow", timeout=5000)
            record = {"file": f"{name}.png", "bytes": len(pixels), "sha256": sha256_bytes(pixels),
                      "paint": paint, "actualOpticalReady": ready, "readiness": readiness,
                      "rangeValue": slider.input_value(), "ariaValueText": slider.get_attribute("aria-valuetext"),
                      "state": host.get_attribute("data-state")}
            report["captures"][name] = record
            return record

        capture("idle-focus")
        page.keyboard.press("ArrowRight")
        if slider.input_value() != "10": raise AssertionError("ArrowRight did not move the actual hosted range by one tenth")
        capture("progress-10")
        page.keyboard.press("Home")
        if slider.input_value() != "0": raise AssertionError("Home did not return the actual hosted range to zero")
        page.keyboard.press("End")
        page.wait_for_function("e => e.getAttribute('data-state') === 'pending'", arg=host_handle, timeout=2000)
        capture("pending")
        page.wait_for_function("e => e.getAttribute('data-state') === 'success'", arg=host_handle, timeout=4000)
        capture("success")
        page.wait_for_function("e => e.getAttribute('data-state') === 'idle'", arg=host_handle, timeout=5000)
        capture("reset")
        report["trustedInput"] = page.evaluate("window.__hostedSlideKeys")
        report["trustedInputVerified"] = trusted_range_keys(report["trustedInput"])
        if not report["trustedInputVerified"]:
            raise AssertionError("hosted range key events were not all trusted and complete")
        report["actualPaintReadyCaptures"] = sum(row["actualOpticalReady"] for row in report["captures"].values())
        report["componentDeploymentCommitVerified"] = False
        report["parityQualified"] = False
        browser.close()
    report_path = output / "slide-to-confirm-hosted-reference-report.json"
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"report": str(report_path), "pinnedDemoVerified": report["pinnedDemoVerified"],
                      "componentDeploymentCommitVerified": report["componentDeploymentCommitVerified"],
                      "parityQualified": False,
                      "screenshots": {key: item["sha256"] for key, item in report["captures"].items()}}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
