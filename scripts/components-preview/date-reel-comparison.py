#!/usr/bin/env python3
"""Capture real local Date Reel states; this script never declares visual parity.

Launches a disposable Chromium or connects to an existing approved CDP endpoint,
and refuses non-loopback origins. It does not install, build, launch, patch, or
time-shift either app.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
from pathlib import Path
from urllib.parse import urljoin, urlparse

REFERENCE = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
REFERENCE_DEMO = "430930f3991a381301f3db1b34aef2268fa0107cbb1ee5f6c97aedb9c4a52491"
KINORA_FIXTURE = "src/components/prism-controls/LabDateReelParityFixture.tsx"
OFFICIAL_ROUTE = "/docs/date-reel"
KINORA_ROUTE = "/prism-controls-lab.html?study=component-parity&family=date-reel&specimen=glass-date-reel-basic&theme=dark&tier=full"
SHORTCUTS = ("In an hour", "Tomorrow, 9:00", "Monday, 9:00")
STATES = ("rest", "keyboard-up", "wheel-down", "shortcut-in-an-hour", "shortcut-tomorrow-at-nine", "shortcut-monday-at-nine")


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def checkout_head(path: Path) -> str:
    return subprocess.check_output(["git", "-C", str(path), "rev-parse", "HEAD"], text=True).strip()


def verify_checkouts(reference_checkout: Path, kinora_checkout: Path, expected_kinora_head: str) -> dict[str, str]:
    ref_head = checkout_head(reference_checkout)
    kinora_head = checkout_head(kinora_checkout)
    if ref_head != REFERENCE:
        raise ValueError(f"reference checkout must be pinned at {REFERENCE}, got {ref_head}")
    if kinora_head != expected_kinora_head:
        raise ValueError(f"Kinora checkout must be pinned at {expected_kinora_head}, got {kinora_head}")
    demo = subprocess.check_output(
        ["git", "-C", str(reference_checkout), "show", f"{REFERENCE}:src/docs/demos/glass-date-reel-basic.tsx"],
        text=True,
    ).encode()
    if hashlib.sha256(demo).hexdigest() != REFERENCE_DEMO:
        raise ValueError("pinned Date Reel demo bytes differ from the verified source")
    if subprocess.check_output(["git", "-C", str(reference_checkout), "status", "--porcelain", "--untracked-files=no"], text=True).strip():
        raise ValueError("reference checkout has tracked modifications; use the exact pinned checkout")
    fixture = kinora_checkout / KINORA_FIXTURE
    if not fixture.is_file():
        raise ValueError("Kinora Date Reel operator fixture is missing")
    return {
        "referenceHead": ref_head,
        "referenceDemoSha256": REFERENCE_DEMO,
        "kinoraHead": kinora_head,
        "kinoraTree": subprocess.check_output(["git", "-C", str(kinora_checkout), "rev-parse", "HEAD^{tree}"], text=True).strip(),
        "kinoraFixtureSha256": sha(fixture),
        "kinoraTrackedDiffFromBaseSha256": hashlib.sha256(subprocess.check_output(
            ["git", "-C", str(kinora_checkout), "diff", "HEAD", "--binary"],
        )).hexdigest(),
    }


def local_base(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("comparison bases must be local loopback HTTP(S) origins")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("comparison bases must be origins without path, query, or fragment")
    return value.rstrip("/")


def finite_rect(rect: dict) -> dict[str, float]:
    keys = ("x", "y", "width", "height")
    if not isinstance(rect, dict) or any(type(rect.get(k)) not in (int, float) or not math.isfinite(rect[k]) for k in keys):
        raise ValueError("native bounds must contain finite x/y/width/height")
    if rect["width"] <= 0 or rect["height"] <= 0:
        raise ValueError("native bounds must be non-empty")
    return {key: float(rect[key]) for key in keys}


def surface_state(samples: list[dict]) -> str:
    if samples and all(item.get("ready") is True and item.get("explicitFallback") is not True
                        and isinstance(item.get("canvas"), dict)
                        and type(item["canvas"].get("width")) is int and item["canvas"]["width"] > 0
                        and type(item["canvas"].get("height")) is int and item["canvas"]["height"] > 0
                        and isinstance(item["canvas"].get("rect"), dict)
                        and item["canvas"]["rect"].get("width", 0) > 0 and item["canvas"]["rect"].get("height", 0) > 0
                        for item in samples):
        return "optical-ready"
    if samples and all(item.get("ready") is not True and item.get("explicitFallback") is True for item in samples):
        return "explicit-fallback"
    if any(item.get("ready") is True or item.get("explicitFallback") is True for item in samples):
        return "mixed-surface-state"
    return "unresolved"


def _route_allowed(route):
    parsed = urlparse(route.request.url)
    if parsed.scheme in {"data", "blob", "about"}:
        route.continue_()
    elif parsed.scheme in {"http", "https"} and parsed.hostname in {"localhost", "127.0.0.1", "::1"}:
        route.continue_()
    else:
        route.abort("blockedbyclient")


def _route_web_socket(web_socket_route, blocked: list[dict]) -> None:
    parsed = urlparse(web_socket_route.url)
    if parsed.scheme in {"ws", "wss"} and parsed.hostname in {"localhost", "127.0.0.1", "::1"}:
        web_socket_route.connect_to_server()
        return
    blocked.append({"scheme": parsed.scheme, "host": parsed.hostname, "path": parsed.path})
    web_socket_route.close(code=1008, reason="non-loopback WebSocket blocked by capture policy")


def _official_reel_index(page) -> int:
    return page.evaluate("""() => {
      const all=[...document.querySelectorAll('.kr-reel')];
      const visible=all.filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
      const matches=visible.filter(e=>{let p=e.parentElement;for(let i=0;p&&i<8;i++,p=p.parentElement){
        const labels=[...p.querySelectorAll('button')].map(b=>b.textContent.trim());
        if(labels.includes('In an hour')&&labels.includes('Tomorrow, 9:00')&&labels.includes('Monday, 9:00'))return true;
      }return false});
      if(matches.length!==1)throw Error('pinned basic Date Reel fixture is ambiguous');return all.indexOf(matches[0]);
    }""")


def _stage_locator(page, side: str):
    if side == "kinora":
        return page.locator(".kp-date-reel-stock")
    reel = page.locator(".kr-reel").nth(_official_reel_index(page))
    return reel.locator("xpath=ancestor::*[.//button[normalize-space(.)='In an hour'] and .//button[normalize-space(.)='Tomorrow, 9:00'] and .//button[normalize-space(.)='Monday, 9:00']][1]")


def _surface_probe(page, side: str) -> list[dict]:
    stage = _stage_locator(page, side)
    selector = ".kp-date-reel-stock-actions button" if side == "kinora" else "button"
    return stage.locator(selector).evaluate_all("""nodes => nodes.map(e => {
      const r=e.getBoundingClientRect(),c=e.querySelector('canvas'),cr=c?.getBoundingClientRect();
      const fallbackMarker=[...e.querySelectorAll('[data-glass-fallback], [data-optical-fallback]')].some(n=>{
        const s=getComputedStyle(n);return n.isConnected&&n.getClientRects().length>0&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0;
      });
      const ready=e.hasAttribute('data-glass-ready')||e.hasAttribute('data-optical-ready')||c?.hasAttribute('data-glass-ready')||c?.hasAttribute('data-optical-ready');
      const root=document.documentElement,visible=e.isConnected&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&Number(getComputedStyle(e).opacity)>0;
      const fallbackPolicy=root.dataset.materialAccessibilityFallback==='active';
      const explicitFallback=fallbackMarker||(!ready&&fallbackPolicy&&visible);
      return {label:e.innerText.trim(),referenceMaterial:e.dataset.referenceMaterial??null,candidateMaterial:e.dataset.candidateMaterial??null,
        ready:!!ready,explicitFallback:!!explicitFallback,
        fallbackSource:fallbackMarker?'surface-marker':explicitFallback?'active-material-accessibility-policy':null,
        diagnostic:c?.dataset.opticalDiagnostic??null,materialCapability:root.dataset.materialCapability??null,
        materialAccessibilityFallback:root.dataset.materialAccessibilityFallback??null,
        canvas:c?{width:c.width,height:c.height,rect:cr?{x:cr.x,y:cr.y,width:cr.width,height:cr.height}:null}:null,
        rect:{x:r.x,y:r.y,width:r.width,height:r.height},disabled:e.disabled};
    })""")


def _state_snapshot(page, side: str, reel) -> dict:
    return reel.evaluate("""root => {
      const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
      const fields=[...root.querySelectorAll('[data-field][role=spinbutton]')].map(e=>({field:e.dataset.field,label:e.getAttribute('aria-label'),now:e.getAttribute('aria-valuenow'),text:e.getAttribute('aria-valuetext'),rect:rect(e)}));
      return {root:rect(root),fields,hiddenValue:root.querySelector('input[type=hidden]')?.value??null,
        locale:document.documentElement.lang||null,clock:new Date().toISOString(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
        documentMode:document.documentElement.dataset.mode||null};
    }""")


def _shortcut_expected_value(page, state: str, wall_clock: str | None = None) -> str:
    return page.evaluate("""args => {
      const d=new Date(args.wallClock??Date.now()),state=args.name;
      if(state==='shortcut-in-an-hour')d.setHours(d.getHours()+1,0,0,0);
      else if(state==='shortcut-tomorrow-at-nine'){d.setDate(d.getDate()+1);d.setHours(9,0,0,0);}
      else if(state==='shortcut-monday-at-nine'){d.setDate(d.getDate()+((8-d.getDay())%7||7));d.setHours(9,0,0,0);}
      else throw Error('unknown Date Reel shortcut state');
      const p=n=>String(n).padStart(2,'0');
      return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    }""", {"name": state, "wallClock": wall_clock})


def _prepare_trusted_event_receipts(page) -> None:
    page.evaluate("""() => {
      window.__dateReelOperatorEvents=[];
      for(const type of ['keydown','wheel','click'])document.addEventListener(type,e=>{
        const t=e.target instanceof Element?e.target:null;
        window.__dateReelOperatorEvents.push({type,isTrusted:e.isTrusted,key:e.key??null,wallClock:new Date().toISOString(),
          field:t?.closest('[role=spinbutton]')?.dataset.field??null,
          button:t?.closest('button')?.innerText.trim()??null});
      },true);
    }""")


def _wait_for_value(page, reel, expected: str | None, previous: str | None) -> None:
    page.evaluate("el => { window.__dateReelOperatorTarget=el; }", reel.element_handle())
    if expected is not None:
        page.wait_for_function("value => window.__dateReelOperatorTarget?.querySelector('input[type=hidden]')?.value === value",
                               arg=expected, timeout=5000)
    else:
        page.wait_for_function("value => window.__dateReelOperatorTarget?.querySelector('input[type=hidden]')?.value !== value",
                               arg=previous, timeout=5000)


def _action_receipt(page, reel, state: str, before: dict, event_start: int, label: str | None = None,
                    expected_value: str | None = None) -> dict:
    after = _state_snapshot(page, "", reel)
    events = page.evaluate("start => window.__dateReelOperatorEvents.slice(start)", event_start)
    expected_event = {"keyboard-up": ("keydown", "ArrowUp", "minute"), "wheel-down": ("wheel", None, "minute")}.get(state)
    if expected_event:
        event_type, key, field = expected_event
        match = next((e for e in events if e["type"] == event_type and e["isTrusted"] is True
                      and (key is None or e["key"] == key) and e["field"] == field), None)
        if match is None:
            raise AssertionError(f"{state} did not produce a trusted event on the actual minute field")
        if before["hiddenValue"] == after["hiddenValue"]:
            raise AssertionError(f"{state} did not change the actual Date Reel value")
        before_minute = next(int(f["now"]) for f in before["fields"] if f["field"] == "minute")
        after_minute = next(int(f["now"]) for f in after["fields"] if f["field"] == "minute")
        if after_minute != (before_minute + 5) % 60:
            raise AssertionError(f"{state} did not advance the minute reel by the pinned five-minute step")
        return {"state": state, "trustedEvent": match, "beforeValue": before["hiddenValue"], "afterValue": after["hiddenValue"]}
    if state.startswith("shortcut-"):
        match = next((e for e in events if e["type"] == "click" and e["isTrusted"] is True
                      and e["button"] and e["button"].find(label) >= 0), None)
        if match is None or after["hiddenValue"] != expected_value:
            raise AssertionError(f"{state} did not produce its pinned value from a trusted click")
        return {"state": state, "trustedEvent": match, "expectedValue": expected_value, "actualValue": after["hiddenValue"]}
    return {"state": "rest", "actualValue": after["hiddenValue"], "interaction": "none"}


def _wait_settled(page, reel) -> None:
    page.wait_for_function("""root => {
      if(!root?.isConnected||!root.getClientRects().length)return false;
      if(root.querySelector('[data-dragging=true]'))return false;
      const fields=[...root.querySelectorAll('[data-field][role=spinbutton]')];if(!fields.length)return false;
      const signature=JSON.stringify(fields.map(e=>{const r=e.getBoundingClientRect(),s=e.querySelector('[data-step=\"0\"]');return [e.getAttribute('aria-valuenow'),r.x,r.y,r.width,r.height,s?getComputedStyle(s).transform:null]}));
      const state=window.__dateReelSettle??{signature:'',count:0};state.count=state.signature===signature?state.count+1:0;state.signature=signature;window.__dateReelSettle=state;
      return state.count>=3;
    }""", arg=reel.element_handle(), timeout=15000)


def _capture(page, out: Path, side: str, state: str, action_receipt: dict) -> dict:
    stage = _stage_locator(page, side)
    stage.wait_for(state="visible", timeout=15000)
    reel = page.locator(".kp-date-reel-stock .kr-reel") if side == "kinora" else page.locator(".kr-reel").nth(_official_reel_index(page))
    _wait_settled(page, reel)
    bounds = stage.evaluate("e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}")
    receipt = {"side": side, "state": state, "stageBounds": finite_rect(bounds), "stateSnapshot": _state_snapshot(page, side, reel),
        "actionReceipt": action_receipt,
        "surfaces": _surface_probe(page, side)}
    viewport_path = out / f"{side}-{state}-viewport.png"
    stage_path = out / f"{side}-{state}-stage.png"
    page.screenshot(path=str(viewport_path), animations="allow", full_page=False)
    stage.screenshot(path=str(stage_path), animations="allow")
    receipt["screenshots"] = [{"file": p.name, "bytes": p.stat().st_size, "sha256": sha(p)} for p in (viewport_path, stage_path)]
    receipt["surfaceQualification"] = surface_state(receipt["surfaces"])
    return receipt


def capture(args) -> dict:
    # Import only when the real runner is invoked; unit contracts do not launch or install a browser.
    from playwright.sync_api import sync_playwright

    reference_base = local_base(args.reference_base)
    kinora_base = local_base(args.kinora_base)
    provenance = verify_checkouts(args.reference_checkout, args.kinora_checkout, args.kinora_sha)
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    report = {"operator": "date-reel-comparison", "visualVerdict": "HOLD", "pairedParity": False,
        "referenceCommit": REFERENCE, "kinoraCommit": args.kinora_sha, "viewport": {"width": args.width, "height": args.height},
        "dpr": args.dpr, "clockPolicy": "native system clock; never overridden", "networkPolicy": "loopback only",
        "provenance": provenance, "captures": [], "pages": {}, "blockedRequests": [], "pageErrors": []}
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True) if args.launch_browser else p.chromium.connect_over_cdp(args.cdp_endpoint)
        context = None
        try:
            context = browser.new_context(viewport={"width": args.width, "height": args.height}, device_scale_factor=args.dpr,
                color_scheme="dark", reduced_motion="no-preference", service_workers="block")
            context.route("**/*", _route_allowed)
            context.route_web_socket("**/*", lambda socket: _route_web_socket(socket, report["blockedRequests"]))
            for side, base, path in (("official", reference_base, OFFICIAL_ROUTE), ("kinora", kinora_base, KINORA_ROUTE)):
                page = context.new_page()
                page.on("pageerror", lambda exc, s=side: report["pageErrors"].append({"side": s, "message": str(exc)[:240]}))
                page.on("requestfailed", lambda req, s=side: report["blockedRequests"].append({"side": s,
                    "url": urlparse(req.url).scheme + "://" + (urlparse(req.url).hostname or "") + urlparse(req.url).path,
                    "resourceType": req.resource_type}))
                response = page.goto(urljoin(base + "/", path.lstrip("/")), wait_until="domcontentloaded", timeout=30000)
                if response is None or not response.ok:
                    raise AssertionError(f"{side} exact route did not return a successful document")
                parsed_url = urlparse(page.url)
                if parsed_url.path != path or parsed_url.query != (urlparse(path).query):
                    raise AssertionError(f"{side} route redirected away from the exact requested route: {parsed_url.path}")
                report["pages"][side] = {"status": response.status, "finalPath": parsed_url.path, "finalQuery": parsed_url.query}
                page.evaluate("document.fonts.ready")
                if side == "kinora":
                    root = page.locator("[data-parity-family='date-reel'][data-parity-specimen='glass-date-reel-basic']")
                    if root.count() != 1:
                        raise AssertionError("separately named Kinora Date Reel route did not mount exactly once")
                    if root.get_attribute("data-parity-qualification") != "source-operator-candidate":
                        raise AssertionError("Kinora route has an unexpected qualification label")
                else:
                    reel_index = _official_reel_index(page)
                reel = page.locator(".kp-date-reel-stock .kr-reel" if side == "kinora" else ".kr-reel").nth(0 if side == "kinora" else reel_index)
                minute = reel.locator("[data-field='minute'][role='spinbutton']")
                if minute.count() != 1:
                    raise AssertionError(f"{side} Date Reel minute control is ambiguous")
                page.wait_for_function("document.fonts.status==='loaded'", timeout=15000)
                reel.scroll_into_view_if_needed()
                _prepare_trusted_event_receipts(page)
                for state in STATES:
                    before = _state_snapshot(page, side, reel)
                    event_start = page.evaluate("() => window.__dateReelOperatorEvents.length")
                    label = None
                    expected_value = None
                    if state == "keyboard-up":
                        minute.focus()
                        page.keyboard.press("ArrowUp")
                    elif state == "wheel-down":
                        box = minute.bounding_box()
                        if not box: raise AssertionError("minute reel has no native pointer bounds")
                        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                        page.mouse.wheel(0, 60)
                    elif state.startswith("shortcut-"):
                        label = {"shortcut-in-an-hour": "In an hour", "shortcut-tomorrow-at-nine": "Tomorrow, 9:00", "shortcut-monday-at-nine": "Monday, 9:00"}[state]
                        expected_value = _shortcut_expected_value(page, state)
                        button = page.get_by_role("button", name=label, exact=True)
                        if button.count() != 1: raise AssertionError(f"{side} shortcut is ambiguous")
                        button.click()
                        click_event = page.evaluate("start => window.__dateReelOperatorEvents.slice(start).find(e => e.type==='click')", event_start)
                        if click_event is None or click_event["isTrusted"] is not True:
                            raise AssertionError(f"{side} shortcut did not produce a trusted click receipt")
                        expected_value = _shortcut_expected_value(page, state, click_event["wallClock"])
                    if state != "rest":
                        _wait_for_value(page, reel, expected_value, before["hiddenValue"])
                    action = _action_receipt(page, reel, state, before, event_start, label, expected_value)
                    report["captures"].append(_capture(page, output, side, state, action))
                if any(item["side"] == side for item in report["pageErrors"]):
                    raise AssertionError(f"{side} page emitted a JavaScript error during the real interaction run")
                report.setdefault("pageLocales", {})[side] = page.evaluate("""() => ({lang:document.documentElement.lang||null,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,day:new Date().toLocaleDateString('en-CA')})""")
                page.close()
            report["sameNativeLocaleAndCivilDay"] = report["pageLocales"]["official"] == report["pageLocales"]["kinora"]
            report["opticalQualification"] = {side: surface_state([c for row in report["captures"] if row["side"] == side for c in row["surfaces"]]) for side in ("official", "kinora")}
            blocked_render_resources = [item for item in report["blockedRequests"] if item.get("resourceType") in {"font", "stylesheet", "image", "media"}]
            report["renderQualification"] = "HOLD: external render resources were blocked; compare only after resolving the listed resources" if blocked_render_resources else "captured with no blocked render resources"
            report["captureOnly"] = True
            report["visualVerdict"] = "HOLD: inspect actual state pairs and materials; capture receipts are not sign-off"
            (output / "date-reel-capture.json").write_text(json.dumps(report, indent=2) + "\n")
            return report
        finally:
            if context is not None:
                context.close()
            if args.launch_browser:
                browser.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    browser = parser.add_mutually_exclusive_group(required=True)
    browser.add_argument("--cdp-endpoint", help="existing approved local Chromium CDP endpoint")
    browser.add_argument("--launch-browser", action="store_true", help="launch a disposable local Chromium owned by this run")
    parser.add_argument("--reference-base", required=True, help="loopback origin serving the exact pinned reference")
    parser.add_argument("--kinora-base", required=True, help="loopback origin serving the exact Kinora preview")
    parser.add_argument("--reference-checkout", required=True, type=Path)
    parser.add_argument("--kinora-checkout", required=True, type=Path)
    parser.add_argument("--kinora-sha", required=True, help="exact Kinora commit under capture")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--width", type=int, default=1440)
    parser.add_argument("--height", type=int, default=900)
    parser.add_argument("--dpr", type=float, default=1.0)
    args = parser.parse_args()
    if args.width < 320 or args.height < 240 or not (0.5 <= args.dpr <= 3):
        parser.error("viewport must be at least 320x240 and DPR between .5 and 3")
    report = capture(args)
    print(json.dumps({"output": str(args.output / "date-reel-capture.json"), "captures": len(report["captures"]), "visualVerdict": report["visualVerdict"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
