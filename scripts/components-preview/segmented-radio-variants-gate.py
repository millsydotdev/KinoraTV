#!/usr/bin/env python3
"""Strict browser gate for the three pinned GlassTabs radio demo variants.

Both pages are real Vite renders of the pinned upstream demo modules and the
independently authored Kinora radio fixture. This gate never synthesizes UI or
normalizes screenshots. Missing WebGL2, fonts, exact source identity, viewport,
theme, selected state, or matching geometry leaves the result blocked/failed.
"""
import argparse
import hashlib
import importlib.metadata
import json
import subprocess
from pathlib import Path
import sys
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from playwright.sync_api import sync_playwright
from renderer_readiness import has_visible_host_composite

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
UPSTREAM_LOCK_SHA256 = "51f170397f43fab52961677eb168f26cf3fc68092ba579f0965fce5e02689893"
PINNED_PLAYWRIGHT = "1.62.0"
GEIST_FONT_SHA256 = "d1be403247b5ee7cb136b88a600508b6a6f5ffd8076c26d34547624fb16818ee"
GEIST_OFL_SHA256 = "6a873c900f584109b13ae0aaf81d6e3cf0a68751a216b03f7b6c68d547057bb4"
VARIANTS = {
    "basic": {"label": "Range", "items": ["Day", "Week", "Month", "Year"], "selected": "Week"},
    "icons": {"label": "Layout", "items": ["List", "Grid", "Rows"], "selected": "Grid"},
    "vertical": {"label": "Tools", "items": ["Select", "Crop", "Type", "Layers"], "selected": "Select"},
}

INIT_OBSERVER = r"""(() => {
 const record = { navigation: location.href, contexts: [], composites: [], drawCalls: 0, errors: [] };
 const contextEntries = new WeakMap();
 const canvasEntries = new WeakMap();
 Object.defineProperty(window, "__segmentedRenderObservation", {value: record, configurable: false});
 const install = proto => {
   if (!proto || proto.__segmentedObserverInstalled) return;
   const original = proto.getContext;
   if (typeof original !== "function") return;
   Object.defineProperty(proto, "__segmentedObserverInstalled", {value: true});
   proto.getContext = function(kind, ...args) {
     const context = original.call(this, kind, ...args);
     if (String(kind).toLowerCase() === "webgl2") {
       const canvas = this;
       const entry = {kind: String(kind), canvasTag: canvas.tagName || "OffscreenCanvas",
         width: canvas.width, height: canvas.height, clientWidth: canvas.clientWidth ?? null,
         clientHeight: canvas.clientHeight ?? null, created: !!context, lost: null,
         drawingBufferWidth: null, drawingBufferHeight: null, draws: 0, index: record.contexts.length, canvasRef: canvas};
       if (context) {
         try {
           canvasEntries.set(canvas, entry);
           entry.lost = context.isContextLost();
           entry.drawingBufferWidth = context.drawingBufferWidth;
           entry.drawingBufferHeight = context.drawingBufferHeight;
           contextEntries.set(context, entry);
           const glProto = Object.getPrototypeOf(context);
           for (const name of ["drawArrays", "drawElements", "drawRangeElements", "drawArraysInstanced", "drawElementsInstanced"]) {
             const method = glProto?.[name];
             if (typeof method !== "function" || method.__segmentedObserved) continue;
             const observed = function(...drawArgs) {
               const activeEntry = contextEntries.get(this);
               const result = method.apply(this, drawArgs);
               if (activeEntry && !this.isContextLost()) {
                 activeEntry.draws++;
                 record.drawCalls++;
                 activeEntry.width = activeEntry.canvasRef.width;
                 activeEntry.height = activeEntry.canvasRef.height;
                 activeEntry.clientWidth = activeEntry.canvasRef.clientWidth ?? null;
                 activeEntry.clientHeight = activeEntry.canvasRef.clientHeight ?? null;
                 activeEntry.lost = false;
                 activeEntry.drawingBufferWidth = this.drawingBufferWidth;
                 activeEntry.drawingBufferHeight = this.drawingBufferHeight;
               }
               return result;
             };
             Object.defineProperty(observed, "__segmentedObserved", {value: true});
             glProto[name] = observed;
           }
         } catch (error) { record.errors.push(String(error)); }
       }
       record.contexts.push(entry);
     }
     return context;
   };
 };
 install(HTMLCanvasElement.prototype);
 if (typeof OffscreenCanvas !== "undefined") install(OffscreenCanvas.prototype);
 const canvas2d = window.CanvasRenderingContext2D?.prototype;
 if (canvas2d && typeof canvas2d.drawImage === "function" && !canvas2d.__segmentedCompositeObserver) {
   const originalDrawImage = canvas2d.drawImage;
   Object.defineProperty(canvas2d, "__segmentedCompositeObserver", {value: true});
   canvas2d.drawImage = function(source, ...args) {
     const tracked = canvasEntries.get(source);
     const result = originalDrawImage.call(this, source, ...args);
     if (tracked && tracked.draws > 0) record.composites.push({
       sourceContextIndex: tracked.index, sourceDrawsAtComposite: tracked.draws,
       successful: true, destinationRef: this.canvas
     });
     return result;
   };
 }
})()"""

PROBE = r"""({side, variant}) => {
 const root = document.querySelector(side === 'official' ? '[data-reference-stage]' : 'main[data-segment-variant]');
 const group = root?.querySelector('[role="radiogroup"]');
 const bounds = node => { const r=node.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
 const labelOf = node => side === 'official' ? node.innerText.trim() : node.labels?.[0]?.innerText.trim();
 const radios = group ? (side === 'official'
   ? [...group.querySelectorAll(':scope > [role="radio"]')]
   : [...group.querySelectorAll('input[type="radio"]')]) : [];
 const items = radios.map(node => {
   const visual = side === 'official' ? node : node.closest('label');
   const s=getComputedStyle(visual);
   const label=labelOf(node), textNode=[...visual.querySelectorAll('span')].find(span=>span.textContent.trim()===label);
   const range=document.createRange();if(textNode)range.selectNodeContents(textNode);
   const textRect=textNode?(()=>{const r=range.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})():null;
   return {label,checked:side === 'official' ? node.getAttribute('aria-checked')==='true' : node.checked,
     disabled:side === 'official' ? node.getAttribute('aria-disabled')==='true' : node.disabled,
     rect:bounds(visual),fontFamily:s.fontFamily,fontSize:s.fontSize,fontWeight:s.fontWeight,lineHeight:s.lineHeight,
     textRect,icons:[...visual.querySelectorAll('svg')].map(svg=>({rect:bounds(svg),viewBox:svg.getAttribute('viewBox')}))};
 });
 let target=null, content={};
 if (variant==='basic') {
   const metric=root?.querySelector(side==='official'?'.text-6xl .tabular-nums, .text-6xl':'.segment-value');
   const caption=root?.querySelector(side==='official'?'.text-sm.text-neutral-600, [class~="dark:text-neutral-400"]':'.segment-caption');
   // Both counters expose their formatted number through an accessible owner;
   // their visible rolling digits are decorative. Pair that value with the
   // separate unit instead of counting duplicated reel text.
   const accessibleValue=side==='official'?metric?.querySelector('.sr-only')?.textContent?.trim():metric?.querySelector('.kp-counter-sr')?.textContent?.trim();
   const value=side==='official'?accessibleValue:accessibleValue?.replace(/^Distance\s+/,'');
   const unitNode=[...(metric?.children||[])].find(node=>node.tagName==='SPAN'&&!node.querySelector('.sr-only, .kp-counter-sr'));
   const unit=unitNode?.textContent?.trim();
   target=metric;
   content={metric:value&&unit?`${value} ${unit}`:null,value,unit,caption:caption?.innerText.trim()};
 } else if (variant==='icons') {
   target=root?.querySelector(side==='official'?'[aria-hidden="true"].grid':'.segment-preview');
   const style=target?getComputedStyle(target):null;
   content={blocks:target?.children.length,columns:style?.gridTemplateColumns,hidden:target?.getAttribute('aria-hidden')==='true'};
 } else {
   target=side==='official'?root?.querySelector('div.w-44.rounded-2xl'):root?.querySelector('.segment-tool-panel');
   content={panelText:target?.innerText.trim().replace(/\s+/g,' '),panelTag:target?.tagName.toLowerCase()};
 }
 const observation=window.__segmentedRenderObservation;
 const canvas=(observation?.contexts||[]).map(({canvasRef,...entry})=>({...entry,sourceConnected:!!canvasRef?.isConnected}));
 const composites=(observation?.composites||[]).map(({destinationRef,...entry})=>{
   const style=destinationRef?getComputedStyle(destinationRef):null,rect=destinationRef?.getBoundingClientRect();
   const destinationConnected=!!destinationRef?.isConnected&&destinationRef instanceof HTMLCanvasElement;
   const destinationVisible=destinationConnected&&!!rect&&rect.width>0&&rect.height>0&&style?.display!=='none'&&style?.visibility!=='hidden'&&Number(style?.opacity??1)>0;
   return {...entry,destinationConnected,destinationVisible,
     ownedByExpectedGroup:!!destinationRef&&!!group?.contains(destinationRef),insideExpectedRoot:!!destinationRef&&!!root?.contains(destinationRef),
     destinationRect:rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:null};
 });
 const hostReady=!!group?.hasAttribute('data-glass-ready');
 const animations=[...document.getAnimations({subtree:true})].filter(a=>a.effect?.target&&root?.contains(a.effect.target)).map(a=>({state:a.playState,time:Number(a.currentTime)}));
 return {found:!!root&&!!group,root:root?bounds(root):null,group:group?bounds(group):null,items,
   target:target?bounds(target):null,content,variant:root?.getAttribute(side==='official'?'data-reference-variant':'data-segment-variant'),
   theme:document.documentElement.dataset[side==='official'?'theme':'segmentTheme']||getComputedStyle(root||document.body).colorScheme,
   viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},fontReady:document.fonts.status==='loaded'&&items.every(item=>document.fonts.check(`${item.fontWeight} ${item.fontSize} ${item.fontFamily.split(',')[0]}`)),
   groupLabel:group?.getAttribute('aria-label'),animations,renderer:{navigation:observation?.navigation,contexts:canvas,composites,drawCalls:observation?.drawCalls||0,errors:observation?.errors||[]},
   webglReady:false,
   rendererHostReady:hostReady,
   errors:window.__comparisonErrors||[]};
}"""


def git_head(path: Path) -> str:
    return subprocess.check_output(["git", "-C", str(path), "rev-parse", "HEAD"], text=True).strip()


def close_rect(left, right, tolerance=0.5):
    return all(abs(left[key] - right[key]) < tolerance for key in ("x", "y", "width", "height"))


def failed_response_record(status, url):
    """Record failed HTTP location without credentials, query strings or fragments."""
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    host = parts.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    try:
        port = parts.port
    except ValueError:
        port = None
    origin = f"{scheme}://{host}" if scheme and host else f"{scheme}://"
    if port is not None:
        origin = f"{origin}:{port}"
    return {"status": int(status), "origin": origin, "path": parts.path or "/"}


def page_has_errors(sample):
    return bool(sample.get("pageErrors") or sample.get("failedResponses"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--official-repo", type=Path, required=True)
    parser.add_argument("--kinora-repo", type=Path, required=True)
    parser.add_argument("--official-url", required=True)
    parser.add_argument("--kinora-url", required=True)
    parser.add_argument("--official-sha", required=True)
    parser.add_argument("--kinora-sha", required=True)
    parser.add_argument("--variant", choices=tuple(VARIANTS), required=True)
    parser.add_argument("--theme", choices=("light", "dark"), required=True)
    parser.add_argument("--width", type=int, choices=(390, 1180, 1440), required=True)
    parser.add_argument("--height", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    expected = VARIANTS[args.variant]
    official_head, kinora_head = git_head(args.official_repo), git_head(args.kinora_repo)
    report = {"classification": "actual Chromium render; visual parity requires independent human review",
              "officialSource": official_head, "requestedOfficial": args.official_sha,
              "kinoraSource": kinora_head, "requestedKinora": args.kinora_sha,
              "variant": args.variant, "theme": args.theme,
              "viewport": {"width": args.width, "height": args.height, "dpr": 1},
              "screenshots": [], "status": "blocked", "visualParity": False, "reason": None, "pages": {}}
    lock_path = args.official_repo / "pnpm-lock.yaml"
    lock_sha = hashlib.sha256(lock_path.read_bytes()).hexdigest() if lock_path.is_file() else None
    try:
        playwright_version = importlib.metadata.version("playwright")
    except importlib.metadata.PackageNotFoundError:
        playwright_version = None
    font_path = args.kinora_repo / "public/parity-fonts/geist-latin-variable.woff2"
    ofl_path = args.kinora_repo / "public/parity-fonts/OFL-1.1.txt"
    font_sha = hashlib.sha256(font_path.read_bytes()).hexdigest() if font_path.is_file() else None
    ofl_sha = hashlib.sha256(ofl_path.read_bytes()).hexdigest() if ofl_path.is_file() else None
    report["pinnedTooling"] = {"officialLockSha256": lock_sha, "expectedOfficialLockSha256": UPSTREAM_LOCK_SHA256,
                               "playwright": playwright_version, "expectedPlaywright": PINNED_PLAYWRIGHT,
                               "geistFontSha256": font_sha, "expectedGeistFontSha256": GEIST_FONT_SHA256,
                               "geistOflSha256": ofl_sha, "expectedGeistOflSha256": GEIST_OFL_SHA256}
    if official_head != UPSTREAM or args.official_sha != UPSTREAM:
        report["reason"] = "official checkout is not the exact pinned upstream commit"
    elif lock_sha != UPSTREAM_LOCK_SHA256:
        report["reason"] = "official pnpm lockfile bytes do not match the verified pinned lock hash"
    elif playwright_version != PINNED_PLAYWRIGHT:
        report["reason"] = "Playwright version does not match the verified pinned browser tooling"
    elif font_sha != GEIST_FONT_SHA256 or ofl_sha != GEIST_OFL_SHA256:
        report["reason"] = "comparison font or complete OFL-1.1 license is missing or differs from the verified bytes"
    elif official_head != args.official_sha or kinora_head != args.kinora_sha:
        report["reason"] = "declared source identity does not match the actual checked out source"
    else:
        params = f"variant={args.variant}&theme={args.theme}"
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(chromium_sandbox=True)
                context = browser.new_context(viewport={"width": args.width, "height": args.height},
                    device_scale_factor=1, color_scheme=args.theme, reduced_motion="reduce", service_workers="block", locale="en-US")
                pages = {}
                for side, base in (("official", args.official_url), ("kinora", args.kinora_url)):
                    page = context.new_page()
                    page_errors = []
                    failed_responses = []
                    page.on("pageerror", lambda error, errors=page_errors: errors.append(str(error)))
                    page.on("console", lambda msg, errors=page_errors: errors.append(f"console: {msg.text}") if msg.type == "error" else None)
                    page.on("response", lambda response, failures=failed_responses: failures.append(
                        failed_response_record(response.status, response.url)) if response.status >= 400 else None)
                    expected_url = f"{base}?{params}"
                    page.add_init_script(INIT_OBSERVER)
                    page.goto(expected_url, wait_until="networkidle", timeout=60000)
                    if page.url != expected_url:
                        raise RuntimeError(f"navigation guard failed: expected {expected_url}, observed {page.url}")
                    page.evaluate("document.fonts.ready")
                    page.wait_for_timeout(1000)
                    sample = page.evaluate(PROBE, {"side": side, "variant": args.variant})
                    sample["webglReady"] = has_visible_host_composite(
                        sample.get("rendererHostReady") is True,
                        sample.get("renderer", {}).get("contexts", []),
                        sample.get("renderer", {}).get("composites", []),
                    )
                    if sample.get("renderer", {}).get("navigation") != expected_url:
                        raise RuntimeError(f"instrumentation navigation identity mismatch for {side}")
                    sample["pageErrors"] = page_errors
                    sample["failedResponses"] = failed_responses
                    report["pages"][side] = sample
                    pages[side] = page
                left, right = report["pages"]["official"], report["pages"]["kinora"]
                dims = left["viewport"] == right["viewport"] == report["viewport"]
                stage = left["root"] and right["root"] and close_rect(left["root"], right["root"])
                group = left["group"] and right["group"] and close_rect(left["group"], right["group"])
                item_labels = [item["label"] for item in left["items"]] == expected["items"] == [item["label"] for item in right["items"]]
                selected = [x["label"] for x in left["items"] if x["checked"]] == [expected["selected"]] == [x["label"] for x in right["items"] if x["checked"]]
                target_geometry = bool(left["target"] and right["target"] and close_rect(left["target"], right["target"]))
                geometry = bool(stage and group and target_geometry and len(left["items"]) == len(right["items"]) and
                                all(close_rect(a["rect"], b["rect"]) for a, b in zip(left["items"], right["items"])))
                icon_geometry = (len(left["items"]) == len(right["items"]) and all(
                    len(a["icons"]) == len(b["icons"]) and all(close_rect(ai["rect"], bi["rect"])
                        for ai, bi in zip(a["icons"], b["icons"]))
                    for a, b in zip(left["items"], right["items"])))
                content_keys = ("panelText",) if args.variant == "vertical" else (
                    ("metric", "caption") if args.variant == "basic" else ("blocks", "columns", "hidden"))
                variant_content = all(left["content"].get(key) not in (None, "", 0, False) and
                                      right["content"].get(key) not in (None, "", 0, False) for key in content_keys)
                content = variant_content and all(left["content"].get(key) == right["content"].get(key) for key in content_keys)
                semantics = (left["groupLabel"] == right["groupLabel"] == expected["label"] and
                             all(item["checked"] == (item["label"] == expected["selected"]) for item in left["items"] + right["items"]))
                font = left["fontReady"] and right["fontReady"] and all(
                    (a["fontSize"], a["fontWeight"], a["lineHeight"]) == (b["fontSize"], b["fontWeight"], b["lineHeight"]) and
                    a["textRect"] and b["textRect"] and close_rect(a["textRect"], b["textRect"])
                    for a, b in zip(left["items"], right["items"]))
                animation = all(not entry["animations"] or all(a["state"] != "running" for a in entry["animations"]) for entry in (left, right))
                gl = left["webglReady"]
                no_errors = not page_has_errors(left) and not page_has_errors(right)
                checks = {"viewportAndDpr": dims, "theme": left["theme"] == right["theme"] == args.theme,
                          "stageAndControlGeometry": geometry, "labels": item_labels, "selectedState": selected,
                          "iconGeometry": icon_geometry, "associatedContent": content and variant_content,
                          "radioSemantics": semantics, "fontMetrics": font, "settledMotion": animation,
                          "upstreamWebgl2Ready": gl, "noPageErrors": no_errors}
                report["checks"] = checks
                if not dims:
                    report["reason"] = "browser viewport or device scale factor mismatch"
                elif not gl:
                    report["reason"] = "pinned reference expected-group host has no visible, connected WebGL2 canvas with a completed draw; visual capture and parity are withheld"
                else:
                    # These are raw screenshots from the actual pages, never a synthetic or stitched render.
                    args.output.mkdir(parents=True, exist_ok=True)
                    for side, page in pages.items():
                        path = args.output / f"{args.variant}-{args.theme}-{args.width}-{side}.png"
                        page.screenshot(path=str(path), animations="disabled")
                        report["screenshots"].append({"side": side, "path": str(path), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
                    report["status"] = "ready-for-human-review" if all(checks.values()) else "rendered-with-mismatch"
                    report["reason"] = "real browser pages captured; no automated or parity pass is claimed"
                context.close()
                browser.close()
        except Exception as error:
            report["reason"] = f"pinned browser execution blocked: {type(error).__name__}: {error}"
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["status"] == "ready-for-human-review" else 2)


if __name__ == "__main__":
    main()
