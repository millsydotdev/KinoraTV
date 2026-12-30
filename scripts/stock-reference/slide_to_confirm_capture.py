#!/usr/bin/env python3
"""Trusted local input/paint witness for the DEV slide-to-confirm specimen.

This operator never contacts the upstream site and never invokes a product action.
It records genuine Playwright keyboard events and hashes screenshots returned by
the browser. The reference route currently expects its honest flat fallback.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

REFERENCE_COMMIT = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
REFERENCE_PATH = "/prism-controls-lab.html?study=component-parity&family=slide-to-confirm"
ROUTE_SELECTOR = 'main[data-parity-family="slide-to-confirm"][data-parity-specimen="glass-slide-to-confirm-compact"]'
RANGE_SELECTOR = '.kp-slide-reference input[type="range"]'


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def same_origin(url: str, origin: str) -> bool:
    parsed, expected = urlsplit(url), urlsplit(origin)
    return (parsed.scheme, parsed.hostname, parsed.port) == (expected.scheme, expected.hostname, expected.port)


def validate_local_origin(value: str) -> str:
    parsed = urlsplit(value)
    if (parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"} or
            parsed.username is not None or parsed.password is not None or parsed.path not in ("", "/") or
            parsed.query or parsed.fragment):
        raise ValueError("capture accepts only a plain HTTP loopback origin")
    return value.rstrip("/")


def optical_readiness(track_ready: bool, canvas_ready: bool) -> tuple[bool, str]:
    if track_ready and canvas_ready:
        return True, "live-ready"
    if not track_ready and not canvas_ready:
        return False, "flat-fallback"
    return False, "inconsistent-readiness-signals"


def trusted_input_complete(events: list[dict]) -> bool:
    keys = {event.get("key") for event in events}
    return bool(events) and {"ArrowRight", "Home", "End"}.issubset(keys) and all(
        event.get("trusted") is True and event.get("targetIsRange") is True for event in events
    )


def git_head(cwd: Path) -> str:
    return subprocess.check_output(["git", "-C", str(cwd), "rev-parse", "HEAD"], text=True).strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:4173", help="already-running local Kinora DEV server")
    parser.add_argument("--output", type=Path, default=Path("slide-to-confirm-capture"))
    args = parser.parse_args()
    try:
        origin = validate_local_origin(args.base_url)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as error:
        raise SystemExit("Playwright is unavailable; install nothing here and run this only in the designated capture environment.") from error

    report = {
        "operator": "slide-to-confirm-trusted-input-paint-v1",
        "kinoraHead": git_head(Path(__file__).resolve().parents[2]),
        "sourceSha256": sha256_bytes(Path(__file__).resolve().parents[2].joinpath("src/components/prism-controls/SlideToConfirmStockReference.tsx").read_bytes()),
        "referenceCommit": REFERENCE_COMMIT,
        "route": REFERENCE_PATH,
        "origin": origin,
        "operatorCaptureComplete": False,
        "parityQualified": False,
        "opticalQualification": "not-qualified",
        "screenshots": {},
        "trustedKeyboardEvents": [],
        "externalRequestsBlocked": [],
        "failures": [],
    }
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, chromium_sandbox=True, timeout=25000)
        page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)

        def guard(route):
            if same_origin(route.request.url, origin):
                route.continue_()
            else:
                report["externalRequestsBlocked"].append(route.request.url)
                route.abort()

        page.route("**/*", guard)
        page.goto(origin + REFERENCE_PATH, wait_until="networkidle", timeout=25000)
        page.locator(ROUTE_SELECTOR).wait_for(state="visible", timeout=10000)
        slider = page.locator(RANGE_SELECTOR)
        slider.wait_for(state="visible", timeout=10000)
        if slider.count() != 1 or slider.get_attribute("aria-label") != "Send":
            raise AssertionError("expected one accessible Send range on the exact DEV route")
        page.keyboard.press("Tab")
        if not slider.evaluate("e => e.matches(':focus-visible')"):
            raise AssertionError("keyboard Tab did not establish visible range focus")
        page.evaluate("""() => {
          window.__slideTrustedKeys = [];
          document.addEventListener('keydown', e => window.__slideTrustedKeys.push({
            trusted: e.isTrusted, key: e.key,
            targetIsRange: e.target instanceof HTMLInputElement && e.target.type === 'range'
          }), true);
        }""")

        def capture(name: str) -> dict:
            route = page.locator(ROUTE_SELECTOR)
            track = page.locator(".kp-slide-reference-track")
            thumb = page.locator(".kp-slide-reference-thumb")
            canvas_ready = track.locator("canvas[data-optical-ready]").count() > 0
            track_ready = track.get_attribute("data-optical-ready") is not None
            ready, ready_status = optical_readiness(track_ready, canvas_ready)
            state = {
                "routeFamily": route.get_attribute("data-parity-family"),
                "specimen": route.get_attribute("data-parity-specimen"),
                "rangeValue": slider.input_value(),
                "ariaValueText": slider.get_attribute("aria-valuetext"),
                "ariaBusy": slider.get_attribute("aria-busy"),
                "focusVisible": slider.evaluate("e => e.matches(':focus-visible')"),
                "trackBox": track.bounding_box(),
                "thumbBox": thumb.bounding_box(),
                "opticalReady": ready,
                "opticalReadiness": ready_status,
                "forcedColors": page.evaluate("matchMedia('(forced-colors: active)').matches"),
                "reducedMotion": page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"),
            }
            if state["routeFamily"] != "slide-to-confirm" or state["specimen"] != "glass-slide-to-confirm-compact":
                raise AssertionError("route identity changed during capture")
            if state["opticalReadiness"] == "inconsistent-readiness-signals":
                raise AssertionError("track readiness and actual canvas readiness disagree")
            image = page.screenshot(path=str(output / f"{name}.png"), animations="allow", full_page=False)
            record = {"png": f"{name}.png", "sha256": sha256_bytes(image), "bytes": len(image), "state": state}
            report["screenshots"][name] = record
            return state

        capture("keyboard-focus-idle")
        page.keyboard.press("ArrowRight")
        if slider.input_value() != "10":
            raise AssertionError("trusted ArrowRight did not move the slider by one tenth")
        capture("progress-10")
        page.keyboard.press("Home")
        if slider.input_value() != "0":
            raise AssertionError("Home did not return the slider to zero")
        page.keyboard.press("End")
        page.wait_for_function("() => document.querySelector('[role=status]')?.textContent === 'Sending'", timeout=1000)
        capture("pending")
        page.wait_for_function("() => document.querySelector('[role=status]')?.textContent === 'Sent'", timeout=2500)
        capture("success")
        page.wait_for_function("() => document.querySelector('[role=status]')?.textContent === ''", timeout=3500)
        capture("reset")
        report["trustedKeyboardEvents"] = page.evaluate("window.__slideTrustedKeys")
        if not trusted_input_complete(report["trustedKeyboardEvents"]):
            raise AssertionError("one or more captured keyboard events were not trusted range input")
        # This route intentionally has no supplied registered backdrop. An actual ready canvas
        # is captured if a future authorized fixture supplies one; absence is never promoted.
        report["opticalQualification"] = "live-ready" if any(item["state"]["opticalReady"] for item in report["screenshots"].values()) else "flat-fallback"
        report["operatorCaptureComplete"] = len(report["screenshots"]) == 5
        browser.close()
    report_path = output / "slide-to-confirm-capture-report.json"
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"report": str(report_path), "operatorCaptureComplete": report["operatorCaptureComplete"],
                      "parityQualified": report["parityQualified"],
                      "opticalQualification": report["opticalQualification"],
                      "screenshots": {key: value["sha256"] for key, value in report["screenshots"].items()}}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
