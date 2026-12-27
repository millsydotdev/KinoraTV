#!/usr/bin/env python3
"""Strict actual-browser comparator for the pinned GlassTabBar demos.

The reference page imports the actual pinned demo modules. Kinora is a separate
first-party React/CSS fixture; no upstream component source is bundled here.
The operator never creates a WebGL/2D context, injects browser rendering code,
or rewrites a screenshot. If the upstream lens is not actually ready, it exits
blocked and withholds images and parity claims.
"""
import argparse
import hashlib
import importlib.metadata
import json
import subprocess
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from playwright.sync_api import sync_playwright
from renderer_readiness import has_visible_host_composite

PINNED_OFFICIAL = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
PINNED_OFFICIAL_LOCK_SHA256 = "51f170397f43fab52961677eb168f26cf3fc68092ba579f0965fce5e02689893"
PINNED_PLAYWRIGHT = "1.62.0"
GEIST_FONT_SHA256 = "d1be403247b5ee7cb136b88a600508b6a6f5ffd8076c26d34547624fb16818ee"
GEIST_OFL_SHA256 = "6a873c900f584109b13ae0aaf81d6e3cf0a68751a216b03f7b6c68d547057bb4"
VARIANTS = {
    "basic": {"groups": {"Music library": ["Music", "Library", "Saved", "Profile"]}, "selected": {"Music library": "Music"}},
    "lens": {
        "groups": {"Frosted lens": ["Home", "Search", "Inbox", "Profile"], "Liquid lens": ["Home", "Search", "Inbox", "Profile"]},
        "selected": {"Frosted lens": "Home", "Liquid lens": "Home"},
    },
}

INIT_OBSERVER = r"""(() => {
 const record = { navigation: location.href, contexts: [], composites: [], drawCalls: 0, errors: [] };
 const contextEntries = new WeakMap();
 const canvasEntries = new WeakMap();
 Object.defineProperty(window, "__tabbarRenderObservation", {value: record, configurable: false});
 const install = proto => {
   if (!proto || proto.__tabbarObserverInstalled) return;
   const original = proto.getContext;
   if (typeof original !== "function") return;
   Object.defineProperty(proto, "__tabbarObserverInstalled", {value: true});
   proto.getContext = function(kind, ...args) {
     const context = original.call(this, kind, ...args);
     if (String(kind).toLowerCase() === "webgl2") {
       const canvas=this,entry={index:record.contexts.length,kind:String(kind),created:!!context,canvasRef:canvas,draws:0,lost:null,
         width:canvas.width,height:canvas.height,clientWidth:canvas.clientWidth??null,clientHeight:canvas.clientHeight??null,
         drawingBufferWidth:null,drawingBufferHeight:null};
       if(context) {
         canvasEntries.set(canvas,entry);
         contextEntries.set(context,entry);
         try {
           entry.lost=context.isContextLost();entry.drawingBufferWidth=context.drawingBufferWidth;entry.drawingBufferHeight=context.drawingBufferHeight;
           const proto=Object.getPrototypeOf(context);
           for(const name of ["drawArrays","drawElements","drawRangeElements","drawArraysInstanced","drawElementsInstanced"]) {
             const method=proto?.[name];
             if(typeof method!=="function"||method.__tabbarObserved)continue;
             const observed=function(...drawArgs) {
               const active=contextEntries.get(this),result=method.apply(this,drawArgs);
               if(active&&!this.isContextLost()) {
                 active.draws++;record.drawCalls++;active.lost=false;
                 active.width=active.canvasRef.width;active.height=active.canvasRef.height;
                 active.clientWidth=active.canvasRef.clientWidth??null;active.clientHeight=active.canvasRef.clientHeight??null;
                 active.drawingBufferWidth=this.drawingBufferWidth;active.drawingBufferHeight=this.drawingBufferHeight;
               }
               return result;
             };
             Object.defineProperty(observed,"__tabbarObserved",{value:true});proto[name]=observed;
           }
         } catch(error) { record.errors.push(String(error)); }
       }
       record.contexts.push(entry);
     }
     return context;
   };
 };
 install(HTMLCanvasElement.prototype);
 if(typeof OffscreenCanvas!=="undefined")install(OffscreenCanvas.prototype);
 const canvas2d=window.CanvasRenderingContext2D?.prototype;
 if(canvas2d&&typeof canvas2d.drawImage==="function"&&!canvas2d.__tabbarCompositeObserver) {
   const originalDrawImage=canvas2d.drawImage;
   Object.defineProperty(canvas2d,"__tabbarCompositeObserver",{value:true});
   canvas2d.drawImage=function(source,...args) {
     const tracked=canvasEntries.get(source),result=originalDrawImage.call(this,source,...args);
     if(tracked&&tracked.draws>0)record.composites.push({sourceContextIndex:tracked.index,sourceDrawsAtComposite:tracked.draws,successful:true,destinationRef:this.canvas});
     return result;
   };
 }
})()"""

PROBE = r"""({side,variant}) => {
 const root=document.querySelector(side==='official'?'[data-tabbar-reference]':'main[data-tabbar-variant]');
 const bounds=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}};
 const groups=root?[...root.querySelectorAll('[role="tablist"]')]:[];
 const records=groups.map(group=>{
   const buttons=[...group.querySelectorAll(':scope > [role="tab"]')];
   const name=group.getAttribute('aria-label')||'';
   return {name,rect:bounds(group),label:group.getAttribute('aria-label'),direction:getComputedStyle(group).direction,
     items:buttons.map(button=>{const s=getComputedStyle(button),icon=button.querySelector('svg'),text=button.querySelector('span:not([aria-hidden])');
       return {label:button.innerText.trim(),selected:button.getAttribute('aria-selected')==='true',disabled:button.disabled,
         tabIndex:button.tabIndex,rect:bounds(button),fontFamily:s.fontFamily,fontSize:s.fontSize,fontWeight:s.fontWeight,lineHeight:s.lineHeight,
         textRect:text?bounds(text):null,icon:icon?bounds(icon):null,role:button.getAttribute('role')};}),
     rendererHostReady:group.hasAttribute('data-glass-ready'),rendererReady:false,
     canvas:[]};
 });
 const observation=window.__tabbarRenderObservation;
 const groupRecords=records.map((entry,index)=>{
   const group=groups[index];
   const contexts=(observation?.contexts||[]).map(({canvasRef,...context})=>({...context,sourceConnected:!!canvasRef?.isConnected}));
   const composites=(observation?.composites||[]).map(({destinationRef,...composite})=>{
     const style=destinationRef?getComputedStyle(destinationRef):null,rect=destinationRef?.getBoundingClientRect();
     const destinationConnected=!!destinationRef?.isConnected&&destinationRef instanceof HTMLCanvasElement;
     const destinationVisible=destinationConnected&&!!rect&&rect.width>0&&rect.height>0&&style?.display!=='none'&&style?.visibility!=='hidden'&&Number(style?.opacity??1)>0;
     return {...composite,destinationConnected,destinationVisible,ownedByExpectedGroup:!!destinationRef&&!!group?.contains(destinationRef),
       insideExpectedRoot:!!destinationRef&&!!root?.contains(destinationRef),destinationRect:rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:null};
   });
   return {...entry,canvas:contexts,composites,rendererReady:false};
 });
 const panels=root?[...root.querySelectorAll('[role="tabpanel"]')].map(p=>({label:p.innerText.trim(),hidden:p.hidden,owner:p.getAttribute('aria-labelledby')})):[];
 const animations=root?[...document.getAnimations({subtree:true})].filter(a=>a.effect?.target&&root.contains(a.effect.target)).map(a=>({state:a.playState,time:Number(a.currentTime)})):[];
 return {found:!!root,variant:root?.getAttribute(side==='official'?'data-tabbar-variant':'data-tabbar-variant'),
   root:root?bounds(root):null,groups,groupRecords,panels,
   theme:document.documentElement.dataset[side==='official'?'theme':'theme']||'',
   dir:document.documentElement.dir||'ltr',viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},
   fontsLoaded:document.fonts.status==='loaded',animations,rendererObservation:{navigation:observation?.navigation,drawCalls:observation?.drawCalls||0,composites:observation?.composites?.length||0,errors:observation?.errors||[]},
   ready:false,
   renderer:side==='official'?'pinned-WebGL-backed-GlassTabBar':root?.querySelector('[data-kinora-tabbar]')?'independent-Kinora-DOM-CSS':'unknown'};
}"""


def head(repo: Path) -> str:
    return subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()


def close_rect(a, b, epsilon=0.5):
    return bool(a and b and all(abs(a[key] - b[key]) < epsilon for key in ("x", "y", "width", "height")))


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
    official, kinora = head(args.official_repo), head(args.kinora_repo)
    report = {"classification": "actual browser evidence only; no automatic visual parity verdict",
              "source": {"official": official, "declaredOfficial": args.official_sha, "kinora": kinora, "declaredKinora": args.kinora_sha},
              "variant": args.variant, "theme": args.theme, "viewport": {"width": args.width, "height": args.height, "dpr": 1},
              "status": "blocked", "reason": None, "checks": {}, "pages": {}, "screenshots": [], "visualParity": False}
    lock_path=args.official_repo / "pnpm-lock.yaml"
    lock_sha=hashlib.sha256(lock_path.read_bytes()).hexdigest() if lock_path.is_file() else None
    font_path=args.kinora_repo / "public/parity-fonts/geist-latin-variable.woff2"
    font_sha=hashlib.sha256(font_path.read_bytes()).hexdigest() if font_path.is_file() else None
    ofl_path=args.kinora_repo / "public/parity-fonts/OFL-1.1.txt"
    ofl_sha=hashlib.sha256(ofl_path.read_bytes()).hexdigest() if ofl_path.is_file() else None
    try: playwright_version=importlib.metadata.version("playwright")
    except importlib.metadata.PackageNotFoundError: playwright_version=None
    report["pinnedInputs"]={"officialLockSha256":lock_sha,"expectedOfficialLockSha256":PINNED_OFFICIAL_LOCK_SHA256,
      "playwright":playwright_version,"expectedPlaywright":PINNED_PLAYWRIGHT,"geistFontSha256":font_sha,
      "expectedGeistFontSha256":GEIST_FONT_SHA256,"geistOflSha256":ofl_sha,"expectedGeistOflSha256":GEIST_OFL_SHA256}
    if official != PINNED_OFFICIAL or args.official_sha != PINNED_OFFICIAL:
        report["reason"] = "reference checkout does not match the exact pinned upstream commit"
    elif lock_sha != PINNED_OFFICIAL_LOCK_SHA256:
        report["reason"] = "official pnpm lockfile does not match the verified pinned digest"
    elif playwright_version != PINNED_PLAYWRIGHT:
        report["reason"] = "Playwright package does not match the exact pinned browser tooling"
    elif font_sha != GEIST_FONT_SHA256 or ofl_sha != GEIST_OFL_SHA256:
        report["reason"] = "comparison font or complete OFL-1.1 license is missing or differs from the verified bytes"
    elif kinora != args.kinora_sha:
        report["reason"] = "declared Kinora source identity does not match checkout"
    else:
        params = f"variant={args.variant}&theme={args.theme}"
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(chromium_sandbox=True)
                context = browser.new_context(viewport={"width": args.width, "height": args.height}, device_scale_factor=1,
                                              color_scheme=args.theme, reduced_motion="reduce", service_workers="block", locale="en-US")
                pages = {}
                page_errors_by_side={}
                for side, base in (("official", args.official_url), ("kinora", args.kinora_url)):
                    page = context.new_page()
                    errors=[]
                    page.on("pageerror",lambda error,target=errors:target.append(str(error)))
                    page.on("console",lambda msg,target=errors:target.append(f"console: {msg.text}") if msg.type=="error" else None)
                    page_errors_by_side[side]=errors
                    expected_url=f"{base}?{params}"
                    page.add_init_script(INIT_OBSERVER)
                    page.goto(expected_url, wait_until="networkidle", timeout=60000)
                    if page.url != expected_url: raise RuntimeError(f"navigation guard failed: expected {expected_url}, observed {page.url}")
                    page.evaluate("document.fonts.ready")
                    page.wait_for_timeout(1000)
                    sample = page.evaluate(PROBE, {"side": side, "variant": args.variant})
                    if sample.get("rendererObservation",{}).get("navigation")!=expected_url:raise RuntimeError(f"instrumentation navigation identity mismatch for {side}")
                    report["pages"][side] = sample
                    pages[side] = page
                left, right = report["pages"]["official"], report["pages"]["kinora"]
                left["pageErrors"]=page_errors_by_side["official"]
                right["pageErrors"]=page_errors_by_side["kinora"]
                for sample in (left, right):
                    for group in sample["groupRecords"]:
                        group["rendererReady"] = has_visible_host_composite(
                            group["rendererHostReady"] is True, group["canvas"], group["composites"])
                left["ready"] = bool(left["groupRecords"]) and all(g["rendererReady"] for g in left["groupRecords"])
                expected = VARIANTS[args.variant]
                left_groups, right_groups = left["groupRecords"], right["groupRecords"]
                group_names = [g["name"] for g in left_groups] == list(expected["groups"]) == [g["name"] for g in right_groups]
                items_exact = group_names and all(
                    [item["label"] for item in left_groups[i]["items"]] == expected["groups"][name] ==
                    [item["label"] for item in right_groups[i]["items"]]
                    for i, name in enumerate(expected["groups"]))
                selected_exact = group_names and all(
                    [item["label"] for item in left_groups[i]["items"] if item["selected"]] == [expected["selected"][name]] ==
                    [item["label"] for item in right_groups[i]["items"] if item["selected"]]
                    for i, name in enumerate(expected["groups"]))
                group_geometry = group_names and all(close_rect(left_groups[i]["rect"], right_groups[i]["rect"])
                                                       for i in range(len(left_groups)))
                item_geometry = group_names and all(
                    len(left_groups[i]["items"]) == len(right_groups[i]["items"]) and
                    all(close_rect(a["rect"], b["rect"]) and close_rect(a["icon"], b["icon"]) and close_rect(a["textRect"], b["textRect"])
                        for a, b in zip(left_groups[i]["items"], right_groups[i]["items"]))
                    for i in range(len(left_groups)))
                font_metrics = group_names and all(
                    (a["fontSize"], a["fontWeight"], a["lineHeight"]) == (b["fontSize"], b["fontWeight"], b["lineHeight"])
                    for i in range(len(left_groups)) for a, b in zip(left_groups[i]["items"], right_groups[i]["items"]))
                panels = args.variant == "lens" or (
                    [panel["label"] for panel in left["panels"]] == expected["groups"]["Music library"] ==
                    [panel["label"] for panel in right["panels"]])
                dims = left["viewport"] == right["viewport"] == report["viewport"]
                motion = all(not sample["animations"] or all(a["state"] != "running" for a in sample["animations"])
                             for sample in (left, right))
                ready = left["ready"]
                no_page_errors=not left["pageErrors"] and not right["pageErrors"] and not left["rendererObservation"]["errors"] and not right["rendererObservation"]["errors"]
                report["checks"] = {"exactLabels": items_exact, "defaultSelected": selected_exact,
                                     "groupGeometry": group_geometry, "itemIconAndTextGeometry": item_geometry,
                                     "fontMetrics": font_metrics, "panelAssociationContent": panels,
                                     "sameViewportDprTheme": dims and left["theme"] == right["theme"] == args.theme,
                                     "motionSettled": motion, "upstreamGlassReady": ready,
                                     "noPageErrorsOrObserverErrors": no_page_errors,
                                     "candidateIsIndependentDomCss": right["renderer"] == "independent-Kinora-DOM-CSS"}
                if not ready:
                    report["reason"] = "pinned Tab Bar expected-group host did not complete a visible WebGL2 draw; actual screenshots withheld"
                else:
                    args.output.mkdir(parents=True, exist_ok=True)
                    for side, page in pages.items():
                        path = args.output / f"tab-bar-{args.variant}-{args.theme}-{args.width}-{side}.png"
                        page.screenshot(path=str(path), animations="disabled")
                        report["screenshots"].append({"side": side, "path": str(path), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
                    report["status"] = "rendered-for-human-review"
                    report["reason"] = "actual browser captures retained; every mismatch requires review, no parity verdict"
                context.close()
                browser.close()
        except Exception as error:
            report["reason"] = f"pinned browser execution blocked: {type(error).__name__}: {error}"
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["status"] == "rendered-for-human-review" and all(report["checks"].values()) else 2)


if __name__ == "__main__":
    main()
