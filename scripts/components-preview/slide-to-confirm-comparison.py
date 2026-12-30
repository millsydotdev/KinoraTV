#!/usr/bin/env python3
"""Capture pinned Slide to Confirm and the real first-party control separately.

This is comparison evidence, not a parity verdict. The upstream control is a
native range; the Kinora control is a draggable button with a two-press keyboard
confirmation. Their geometry and state machines are recorded independently.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
DEMO_PATH = "src/docs/demos/glass-slide-to-confirm-compact.tsx"
DEMO_BLOB = "9777db9624d234347f968e15dafd26ceca083080"
COMPONENT = "src/components/prism-controls/PrismSlideToConfirm.tsx"
KINORA_ROUTE = ("/prism-controls-lab.html?study=component-parity&family=button&"
                "specimen=glass-slide-to-confirm-compact&theme=dark&tier=full")
OFFICIAL_ROUTE = "/docs/slide-to-confirm"
ORIGINS = {"official": "http://127.0.0.1:4202", "kinora": "http://127.0.0.1:4201"}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verify_source(reference: Path, kinora: Path, expected_kinora: str) -> dict:
    def git(path: Path, *args: str) -> str:
        return subprocess.check_output(["git", "-C", str(path), *args], text=True).strip()
    if git(reference, "rev-parse", "HEAD") != UPSTREAM:
        raise ValueError("official reference checkout is not at the pinned source commit")
    if git(kinora, "rev-parse", "HEAD") != expected_kinora:
        raise ValueError("Kinora checkout does not match the requested candidate commit")
    blob = git(reference, "rev-parse", f"{UPSTREAM}:{DEMO_PATH}")
    if blob != DEMO_BLOB:
        raise ValueError("pinned upstream demo blob differs from the reviewed source")
    demo = subprocess.check_output(["git", "-C", str(reference), "show", f"{UPSTREAM}:{DEMO_PATH}"])
    candidate = kinora / COMPONENT
    if not candidate.is_file():
        raise ValueError("first-party Slide to Confirm component is missing")
    source = candidate.read_bytes()
    required = (b"export function PrismSlideToConfirm", b"onPointerDown", b"onKeyDown")
    if not all(token in source for token in required):
        raise ValueError("first-party candidate source is not the expected interactive component")
    return {"upstreamCommit": UPSTREAM, "upstreamDemoBlob": blob,
            "upstreamDemoSha256": sha(demo), "kinoraCommit": expected_kinora,
            "kinoraTree": git(kinora, "rev-parse", "HEAD^{tree}"),
            "kinoraComponentSha256": sha(source)}


def local_origin(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("capture origins must be loopback HTTP")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("capture values must be loopback origins without a route")
    return value.rstrip("/")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-checkout", type=Path, required=True)
    parser.add_argument("--kinora-checkout", type=Path, default=Path("."))
    parser.add_argument("--kinora-sha", required=True)
    parser.add_argument("--reference-base", default=ORIGINS["official"])
    parser.add_argument("--kinora-base", default=ORIGINS["kinora"])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    reference_base, kinora_base = local_origin(args.reference_base), local_origin(args.kinora_base)
    if reference_base == kinora_base:
        raise ValueError("official and first-party apps must use separate loopback origins")
    proof = verify_source(args.reference_checkout.resolve(), args.kinora_checkout.resolve(), args.kinora_sha)
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=False)
    report = {"classification": "independent source and interaction comparison; no parity or release claim",
              "source": proof, "origins": {"official": reference_base, "kinora": kinora_base},
              "viewportCases": [], "blockedRequests": [], "websocketRequestsBlocked": [],
              "differences": ["official uses native input[type=range] with Arrow/Home/End semantics",
                              "Kinora uses a 44px button in a 48px track; Enter/Space arm then confirm",
                              "official auto-resets after success; Kinora success remains locked until route reload"],
              "parityQualified": False, "errors": []}

    def safe_url(url: str) -> dict:
        p = urlparse(url)
        return {"scheme": p.scheme, "host": p.hostname, "path": p.path}

    def box(page, selector: str) -> dict:
        return page.locator(selector).evaluate("e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,role:e.getAttribute('role'),label:e.getAttribute('aria-label'),value:e.getAttribute('aria-valuenow'),state:e.closest('[data-state]')?.getAttribute('data-state')??e.closest('[data-outcome]')?.getAttribute('data-outcome')??null,rect:{x:r.x,y:r.y,width:r.width,height:r.height},layout:{width:e.offsetWidth,height:e.offsetHeight},font:{family:s.fontFamily,size:s.fontSize,weight:s.fontWeight},disabled:e.disabled??false,focusVisible:e.matches(':focus-visible')}}")

    def webgl(page, selector: str) -> dict:
        return page.locator(selector).evaluate("""e=>{
          const c=e.matches('canvas')?e:e.querySelector('canvas');
          if(!c)return {canvas:false,ready:false,reason:'no-canvas'};
          const marker=c.hasAttribute('data-optical-ready')||e.hasAttribute('data-optical-ready')||e.hasAttribute('data-glass-ready')||c.hasAttribute('data-glass-ready');
          const gl=c.getContext('webgl2')||c.getContext('webgl');
          if(!gl)return {canvas:true,ready:false,marker,reason:'webgl-context-unavailable',width:c.width,height:c.height};
          const w=Math.min(c.width,128),h=Math.min(c.height,128),buf=new Uint8Array(w*h*4);
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
          let nonzero=0;for(let i=0;i<buf.length;i++)if(buf[i])nonzero++;
          return {canvas:true,ready:marker&&c.width>0&&c.height>0&&nonzero>0,marker,
            width:c.width,height:c.height,readPixelsNonzeroBytes:nonzero,context:gl instanceof WebGL2RenderingContext?'webgl2':'webgl'};
        }""")

    def install_guard(page, origin: str):
        side_origin = urlparse(origin)
        allowed_host = side_origin.hostname
        allowed_port = side_origin.port
        def route(request_route):
            p = urlparse(request_route.request.url)
            if p.scheme in {"data", "blob", "about"} or (p.scheme == "http" and p.hostname == allowed_host and p.port == allowed_port):
                request_route.continue_()
            else:
                report["blockedRequests"].append(safe_url(request_route.request.url))
                request_route.abort("blockedbyclient")
        page.route("**/*", route)
        def guard_websocket(socket):
            p = urlparse(socket.url)
            if p.scheme == "ws" and p.hostname == allowed_host and p.port == allowed_port:
                socket.connect_to_server()
            else:
                report["websocketRequestsBlocked"].append(safe_url(socket.url))
                socket.close()
        page.route_web_socket("**/*", guard_websocket)

    def page_for(browser, side: str, case: str):
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1,
                                      color_scheme="light" if case == "light" else "dark",
                                      reduced_motion="reduce" if case == "reduced-motion" else "no-preference",
                                      forced_colors="active" if case == "forced-colors" else "none",
                                      has_touch=True, service_workers="block")
        page = context.new_page()
        base = reference_base if side == "official" else kinora_base
        install_guard(page, base)
        route = OFFICIAL_ROUTE if side == "official" else KINORA_ROUTE.replace("theme=dark", "theme=light" if case == "light" else "theme=dark")
        page.goto(base + route, wait_until="domcontentloaded", timeout=30000)
        expected_path = OFFICIAL_ROUTE if side == "official" else "/prism-controls-lab.html"
        if urlparse(page.url).path != expected_path:
            raise AssertionError(f"{side} app redirected away from the exact comparison route")
        if side == "official" and (urlparse(page.url).query or urlparse(page.url).fragment):
            raise AssertionError("official documentation route gained an unexpected query or fragment")
        if side == "kinora":
            route_owner = page.locator("main[data-parity-specimen]")
            if route_owner.count() != 1 or route_owner.get_attribute("data-parity-specimen") != "glass-slide-to-confirm-compact" or route_owner.get_attribute("data-parity-reference") != UPSTREAM:
                raise AssertionError("first-party page did not mount the exact pinned Slide specimen identity")
            if route_owner.get_attribute("data-parity-component-family") != "slide-to-confirm":
                raise AssertionError("first-party route family identity is missing")
        environment = page.evaluate("""()=>({forced:matchMedia('(forced-colors: active)').matches,
          reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
          colorScheme:matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'})""")
        expected_scheme = "light" if case == "light" else "dark"
        if (environment["forced"] != (case == "forced-colors") or
                environment["reducedMotion"] != (case == "reduced-motion") or
                environment["colorScheme"] != expected_scheme):
            raise AssertionError(f"browser did not apply the requested media environment: {environment}")
        page.locator("body").wait_for(state="visible", timeout=10000)
        return context, page

    def record(page, side: str, state: str, selector: str) -> dict:
        control = page.locator(selector)
        control.wait_for(state="visible", timeout=10000)
        data = {"state": state, "control": box(page, selector), "document": page.evaluate("""()=>({url:location.pathname,scroll:{x:scrollX,y:scrollY},viewport:{width:innerWidth,height:innerHeight},theme:{scheme:getComputedStyle(document.documentElement).colorScheme,forced:matchMedia('(forced-colors: active)').matches,reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches},fonts:document.fonts.status})"""),
                "screenshot": None}
        if side == "kinora":
            data["optical"] = webgl(page, selector)
        name = f"{side}-{state}.png"
        payload = page.screenshot(path=str(out / name), full_page=True, animations="allow", timeout=10000)
        data["screenshot"] = {"file": name, "bytes": len(payload), "sha256": sha(payload)}
        return data

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, chromium_sandbox=True, timeout=30000)
            for case in ("dark", "light", "reduced-motion", "forced-colors"):
                pair = {"case": case, "viewport": {"width": 1440, "height": 900}, "deviceScaleFactor": 1,
                        "classification": "actual states recorded independently; geometry/behavior differences remain explicit", "sides": {}}
                for side in ("official", "kinora"):
                    context, page = page_for(browser, side, case)
                    selector = '[data-glass-host] input[type="range"]' if side == "official" else '.kp-parity-slide-to-confirm .kitHandle'
                    if side == "official":
                        control = page.get_by_role("slider", name="Send", exact=True)
                        if control.count() != 1: raise AssertionError("pinned compact demo range is missing or ambiguous")
                        selector = '[data-glass-host] input[type="range"]'
                    else:
                        control = page.get_by_role("button", name="Send", exact=True)
                        if control.count() != 1: raise AssertionError("actual first-party Slide to Confirm button is missing or ambiguous")
                    side_data = {"rest": record(page, side, "rest", selector)}
                    # Trusted tab navigation is retained as an event receipt; no synthetic focus calls.
                    page.evaluate("window.__slideEvents=[];document.addEventListener('keydown',e=>window.__slideEvents.push({key:e.key,trusted:e.isTrusted,target:e.target.tagName,role:e.target.getAttribute('role'),rangeTarget:e.target instanceof HTMLInputElement&&e.target.type==='range'}),true)")
                    focused = False
                    for _ in range(48):
                        page.keyboard.press("Tab")
                        if control.evaluate("e=>e===document.activeElement"):
                            focused = True
                            break
                    side_data["focusTabReachedControl"] = focused
                    side_data["focus"] = record(page, side, "focus", selector)
                    if case == "dark":
                        if side == "official":
                            page.keyboard.press("ArrowRight")
                            if control.input_value() != "10":
                                raise AssertionError("official ArrowRight did not move the pinned range by one step")
                            side_data["keyboard-progress"] = record(page, side, "keyboard-progress", selector)
                            page.keyboard.press("Home")
                            if control.input_value() != "0":
                                raise AssertionError("official Home did not reset the pinned range")
                            page.keyboard.press("End")
                        else:
                            page.keyboard.press("Enter")
                            if control.get_attribute("data-armed") != "true":
                                raise AssertionError("first-party Enter did not arm the real confirmation control")
                            side_data["keyboard-armed"] = record(page, side, "keyboard-armed", selector)
                            page.keyboard.press("Enter")
                        page.wait_for_function("""side=>side==='official'?document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='pending':document.querySelector('.kp-parity-slide-to-confirm .kitTrack')?.getAttribute('data-outcome')==='pending'""", arg=side, timeout=5000)
                        side_data["keyboard-pending"] = record(page, side, "keyboard-pending", selector)
                        page.wait_for_function("""side=>side==='official'?document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='success':document.querySelector('.kp-parity-slide-to-confirm .kitTrack')?.getAttribute('data-outcome')==='success'""", arg=side, timeout=5000)
                        side_data["keyboard-success"] = record(page, side, "keyboard-success", selector)
                        if side == "official":
                            page.wait_for_function("document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='idle'", timeout=5000)
                            side_data["auto-reset"] = record(page, side, "auto-reset", selector)
                        else:
                            side_data["successPersists"] = page.locator('.kp-parity-slide-to-confirm .kitTrack').get_attribute("data-outcome") == "success"
                        side_data["trustedKeyboardTrace"] = page.evaluate("window.__slideEvents")
                        expected_keys = ["ArrowRight", "Home", "End"] if side == "official" else ["Enter", "Enter"]
                        key_rows = [item for item in side_data["trustedKeyboardTrace"] if item["key"] in expected_keys]
                        targets_match = all((item["target"] == "INPUT" and item["rangeTarget"]) if side == "official"
                                            else (item["target"] == "BUTTON") for item in key_rows)
                        if (not side_data["focusTabReachedControl"] or [item["key"] for item in key_rows] != expected_keys or
                                not targets_match or not all(item["trusted"] for item in key_rows)):
                            raise AssertionError(f"{side} keyboard path lacked actual trusted Tab/key events")
                        if side == "official":
                            # A separate instance starts at rest so pointer input is independent of keyboard completion.
                            context.close()
                            context, page = page_for(browser, side, case)
                            control = page.get_by_role("slider", name="Send", exact=True)
                            selector = '[data-glass-host] input[type="range"]'
                        else:
                            context.close()
                            context, page = page_for(browser, side, case)
                            control = page.get_by_role("button", name="Send", exact=True)
                            selector = '.kp-parity-slide-to-confirm .kitHandle'
                        start = control.bounding_box()
                        host = control.locator("xpath=ancestor::*[@data-glass-host][1]") if side == "official" else page.locator(".kp-parity-slide-to-confirm .kitTrack")
                        parent = host.bounding_box()
                        if not start or not parent: raise AssertionError(f"{side} control geometry unavailable")
                        events = []
                        page.evaluate("window.__slidePointers=[];for(const t of ['pointerdown','pointermove','pointerup','touchstart','touchend'])document.addEventListener(t,e=>window.__slidePointers.push({type:t,trusted:e.isTrusted,pointerType:e.pointerType??null,target:e.target.tagName}),true)")
                        page.mouse.move(start["x"] + start["width"] / 2, start["y"] + start["height"] / 2)
                        page.mouse.down()
                        page.mouse.move(parent["x"] + parent["width"] - 2, start["y"] + start["height"] / 2, steps=12)
                        page.mouse.up()
                        page.wait_for_function("""side=>side==='official'?document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='pending':document.querySelector('.kp-parity-slide-to-confirm .kitTrack')?.getAttribute('data-outcome')==='pending'""", arg=side, timeout=5000)
                        side_data["pointer-pending"] = record(page, side, "pointer-pending", selector)
                        page.wait_for_function("""side=>side==='official'?document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='success':document.querySelector('.kp-parity-slide-to-confirm .kitTrack')?.getAttribute('data-outcome')==='success'""", arg=side, timeout=5000)
                        side_data["pointer-success"] = record(page, side, "pointer-success", selector)
                        side_data["trustedPointerTrace"] = page.evaluate("window.__slidePointers")
                        pointer_rows = side_data["trustedPointerTrace"]
                        if (not pointer_rows or not all(item["trusted"] for item in pointer_rows) or
                                not any(item["type"] == "pointerdown" for item in pointer_rows) or
                                not any(item["type"] == "pointerup" for item in pointer_rows)):
                            raise AssertionError(f"{side} pointer path lacked trusted browser events")
                        context.close()

                        # CDP touch input is sent to a disposable touch-capable
                        # browser page; the DOM receipt must still show trusted
                        # touch/pointer events on the real control.
                        context, page = page_for(browser, side, case)
                        if side == "official":
                            control = page.get_by_role("slider", name="Send", exact=True)
                            selector = '[data-glass-host] input[type="range"]'
                            host = control.locator("xpath=ancestor::*[@data-glass-host][1]")
                        else:
                            control = page.get_by_role("button", name="Send", exact=True)
                            selector = '.kp-parity-slide-to-confirm .kitHandle'
                            host = page.locator(".kp-parity-slide-to-confirm .kitTrack")
                        start = control.bounding_box()
                        parent = host.bounding_box()
                        if not start or not parent: raise AssertionError(f"{side} touch geometry unavailable")
                        page.evaluate("window.__slideTouches=[];for(const t of ['touchstart','touchmove','touchend','pointerdown','pointermove','pointerup'])document.addEventListener(t,e=>window.__slideTouches.push({type:t,trusted:e.isTrusted,pointerType:e.pointerType??null,target:e.target.tagName}),true)")
                        cdp = context.new_cdp_session(page)
                        x0, y0 = start["x"] + start["width"] / 2, start["y"] + start["height"] / 2
                        x1, y1 = parent["x"] + parent["width"] - 2, y0
                        def touch_event(event_type, x, y, force):
                            cdp.send("Input.dispatchTouchEvent", {"type": event_type,
                                "touchPoints": [] if event_type == "touchEnd" else [{"x": x, "y": y, "id": 1,
                                    "radiusX": 1, "radiusY": 1, "force": force}]})
                        touch_event("touchStart", x0, y0, 1)
                        for step in range(1, 13):
                            fraction = step / 12
                            touch_event("touchMove", x0 + (x1 - x0) * fraction, y0 + (y1 - y0) * fraction, 1)
                        touch_event("touchEnd", x1, y1, 0)
                        page.wait_for_function("""side=>side==='official'?document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='pending':document.querySelector('.kp-parity-slide-to-confirm .kitTrack')?.getAttribute('data-outcome')==='pending'""", arg=side, timeout=5000)
                        side_data["touch-pending"] = record(page, side, "touch-pending", selector)
                        page.wait_for_function("""side=>side==='official'?document.querySelector('[data-glass-host]')?.getAttribute('data-state')==='success':document.querySelector('.kp-parity-slide-to-confirm .kitTrack')?.getAttribute('data-outcome')==='success'""", arg=side, timeout=5000)
                        side_data["touch-success"] = record(page, side, "touch-success", selector)
                        side_data["trustedTouchTrace"] = page.evaluate("window.__slideTouches")
                        touch_rows = side_data["trustedTouchTrace"]
                        if (not touch_rows or not all(item["trusted"] for item in touch_rows) or
                                not any(item["type"] == "touchstart" for item in touch_rows) or
                                not any(item["type"] == "touchend" for item in touch_rows)):
                            raise AssertionError(f"{side} touch path lacked trusted browser events")
                        context.close()
                    else:
                        side_data["trustedKeyboardTrace"] = page.evaluate("window.__slideEvents")
                        context.close()
                    pair["sides"][side] = side_data
                report["viewportCases"].append(pair)
            browser.close()
    except BaseException as error:
        report["errors"].append({"type": type(error).__name__, "message": str(error)})
        raise
    finally:
        report_path = out / "slide-to-confirm-comparison-report.json"
        report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"report": str(out / "slide-to-confirm-comparison-report.json"),
                      "cases": len(report["viewportCases"]), "parityQualified": False,
                      "blockedRequests": len(report["blockedRequests"]),
                      "websocketRequestsBlocked": len(report["websocketRequestsBlocked"])}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
