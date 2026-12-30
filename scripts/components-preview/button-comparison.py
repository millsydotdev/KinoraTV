#!/usr/bin/env python3
"""Capture a single pinned native Button specimen from two local dev servers."""
import argparse
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from PIL import Image
from io import BytesIO
from playwright.sync_api import sync_playwright

REF = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
LOOPBACK = {"127.0.0.1", "localhost", "::1"}


def loopback_url(url):
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and parsed.hostname in LOOPBACK


def capture(page, button, out, side, state, mode):
    ready=button.evaluate("""async e => {
      const start=performance.now();let prior=null,steady=0;
      while(performance.now()-start<2500){
        await new Promise(requestAnimationFrame);
        const r=e.getBoundingClientRect(),s=getComputedStyle(e);
        const now=[r.x,r.y,r.width,r.height,s.display,s.visibility,s.opacity,e.disabled,e.isConnected];
        if(now[2]>0&&now[3]>0&&now[4]!=='none'&&now[5]==='visible'&&Number(now[6])>0&&!now[7]&&now[8])
          steady=JSON.stringify(now)===JSON.stringify(prior)?steady+1:1;
        else steady=0;
        prior=now;
        if(steady>=3)return {steady,elapsedMs:performance.now()-start};
      }
      throw Error('button did not reach three consecutive visible, connected geometry samples within 2500ms');
    }""")
    sample = button.evaluate("""e => {
      const r=e.getBoundingClientRect(),s=getComputedStyle(e),root=document.documentElement;
      return {tag:e.tagName,type:e.type,disabled:e.disabled,text:e.innerText.trim(),
        connected:e.isConnected,visible:s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0,
        focus:document.activeElement===e,focusVisible:e.matches(':focus-visible'),
        pressed:e.matches(':active'),rect:{x:r.x,y:r.y,width:r.width,height:r.height},
        viewport:{width:innerWidth,height:innerHeight},forced:matchMedia('(forced-colors:active)').matches,
        reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,
        background:s.backgroundColor,outlineStyle:s.outlineStyle,outlineWidth:s.outlineWidth,
        rootTheme:root.dataset.theme||null};
    }""")
    assert sample["tag"] == "BUTTON" and sample["type"] == "button" and not sample["disabled"] and sample["connected"]
    assert sample["text"] == "Clear" and sample["visible"]
    assert sample["pressed"] is (state == "held"), f"{side}: native pressed state disagrees with capture state"
    assert sample["forced"] is (mode == "forced"), f"{side}: forced-colors media state disagrees with requested mode"
    assert sample["reduced"] is (mode == "reduced"), f"{side}: reduced-motion media state disagrees with requested mode"
    expected_theme = ("dark" if mode == "dark" else "light") if side == "official" else ("kinora-default" if mode == "dark" else "light")
    assert sample["rootTheme"] == expected_theme, f"{side}: observed root theme disagrees with {mode} capture"
    if state == "focus": assert sample["focus"] and sample["focusVisible"], f"{side}: real keyboard focus witness missing"
    r=sample["rect"]
    assert r["width"] >= 44 and r["height"] >= 44
    assert r["x"] >= 0 and r["y"] >= 0 and r["x"]+r["width"] <= sample["viewport"]["width"] and r["y"]+r["height"] <= sample["viewport"]["height"]
    png=button.screenshot(animations="allow", timeout=5000)
    image=Image.open(BytesIO(png)).convert("RGBA")
    assert image.width >= 44 and image.height >= 44
    pixels=list(image.getdata())
    assert len(set(pixels)) > 1, "button crop has no painted contrast"
    path=out/f"{side}-{state}.png";path.write_bytes(png)
    sample.update({"paintReadiness":ready,"png":path.name,"pngSha256":hashlib.sha256(png).hexdigest(),"pngSize":[image.width,image.height],"pixelColors":len(set(pixels))})
    return sample


def install_trace(button):
    button.evaluate("""e => {
      const trace=[];
      for(const type of ['pointerdown','pointerup','click']) e.addEventListener(type,event=>trace.push({type,trusted:event.isTrusted,targetOwned:event.target===e||e.contains(event.target)}),true);
      globalThis.__buttonCaptureTrace=trace;
    }""")


def run_side(browser, base, side, out, viewport, mode):
    assert loopback_url(base), "only local loopback app URLs are allowed"
    parsed=urlparse(base)
    if side == "official":
        assert parsed.path.rstrip("/").endswith("/docs/button"), "official source must be the pinned Button docs route"
    else:
        assert parsed.path.rstrip("/").endswith("/prism-controls-lab.html"), "Kinora source must be the local Controls Lab fixture route"
        query=parse_qs(parsed.query)
        expected_theme="kinora-default" if mode == "dark" else "light"
        assert query.get("study")==["component-parity"] and query.get("family")==["button"], "Kinora source must be the DEV-only Button parity route"
        assert query.get("theme",["kinora-default"])[0] == expected_theme, f"Kinora route theme must be {expected_theme} for {mode} capture"
    context=browser.new_context(viewport={"width":viewport,"height":900},service_workers="block",
        color_scheme="dark" if mode == "dark" else "light",
        forced_colors="active" if mode == "forced" else "none",
        reduced_motion="reduce" if mode == "reduced" else "no-preference")
    blocked=[]
    def local_only(route):
        if loopback_url(route.request.url): route.continue_()
        else:
            blocked.append(route.request.url)
            route.abort()
    context.route("**/*",local_only)
    page=context.new_page();page_errors=[]
    page.on("pageerror",lambda error:page_errors.append(str(error)))
    if side == "official":
        official_theme = "dark" if mode == "dark" else "light"
        context.add_init_script(f"localStorage.setItem('liquid-glass-theme','{official_theme}')")
    page.goto(base,wait_until="domcontentloaded",timeout=15000)
    expected_path = "/docs/button" if side == "official" else "/prism-controls-lab.html"
    assert urlparse(page.url).path.rstrip("/").endswith(expected_path), f"{side}: unexpected final route {page.url}"
    page.evaluate("document.fonts.ready")
    if side == "official":
        demo=page.locator("figure").filter(has=page.get_by_text("Every prop, side by side",exact=True))
        assert demo.count()==1, "official source must expose the glass-button-props demo owner"
        button=demo.get_by_role("button",name="Clear",exact=True)
    else:
        root=page.locator('main[data-parity-family="button"][data-parity-specimen="glass-button-props"]')
        assert root.count()==1 and root.get_attribute("data-parity-reference")==REF
        button=root.get_by_role("button",name="Clear",exact=True)
    assert button.count()==1, f"{side}: expected exactly one pinned Clear button"
    button.wait_for(state="visible",timeout=10000)
    out.mkdir(parents=True,exist_ok=True)
    initial_placement=button.evaluate("""e => {const r=e.getBoundingClientRect();return {rect:{x:r.x,y:r.y,width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY}}}""")
    button.scroll_into_view_if_needed()
    settled_placement=button.evaluate("""e => {const r=e.getBoundingClientRect();return {rect:{x:r.x,y:r.y,width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY}}}""")
    (out/f"{side}-target-placement.json").write_text(json.dumps({"side":side,"initial":initial_placement,"afterScrollIntoView":settled_placement},indent=2)+"\n")
    result={"side":side,"url":base,"mode":mode,"captures":{}}
    page.mouse.move(0,0)
    result["captures"]["rest"]=capture(page,button,out,side,"rest",mode)
    for _ in range(120):
        if button.evaluate("e=>document.activeElement===e"): break
        page.keyboard.press("Tab")
    assert button.evaluate("e=>document.activeElement===e&&e.matches(':focus-visible')"), f"{side}: button was not reached by real Tab"
    result["captures"]["focus"]=capture(page,button,out,side,"focus",mode)
    install_trace(button)
    box=button.bounding_box();assert box
    page.mouse.move(box["x"]+box["width"]/2,box["y"]+box["height"]/2)
    page.mouse.down();result["captures"]["held"]=capture(page,button,out,side,"held",mode)
    page.mouse.up();result["captures"]["released"]=capture(page,button,out,side,"released",mode)
    trace=button.evaluate("()=>globalThis.__buttonCaptureTrace||[]")
    for kind in ("pointerdown","pointerup","click"):
        event=next((e for e in trace if e["type"]==kind),None)
        assert event and event["trusted"] is True and event["targetOwned"] is True, f"{side}: missing real trusted {kind}"
    assert not blocked, f"{side}: external network request attempted: {blocked}"
    assert not page_errors, f"{side}: page errors occurred: {page_errors}"
    result["trustedEvents"]=trace
    result["blockedRequests"]=blocked;result["pageErrors"]=page_errors
    context.close();return result


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--official-url",required=True,help="local upstream /docs/button route; captures the owned ‘Every prop, side by side’ glass-button-props demo")
    parser.add_argument("--kinora-url",required=True,help="local DEV route ?study=component-parity&family=button")
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--viewport",type=int,default=390)
    parser.add_argument("--mode",choices=("light","dark","forced","reduced"),default="light")
    args=parser.parse_args()
    assert args.viewport in (390,1440)
    args.out.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(headless=True)
        receipt={"reference":REF,"scope":"single Button specimen; no parity assertion","viewport":args.viewport,"mode":args.mode,"sides":[]}
        receipt["sides"].append(run_side(browser,args.official_url,"official",args.out,args.viewport,args.mode))
        receipt["sides"].append(run_side(browser,args.kinora_url,"kinora",args.out,args.viewport,args.mode))
        browser.close()
    (args.out/"button-capture-receipt.json").write_text(json.dumps(receipt,indent=2)+"\n")


if __name__ == "__main__": main()
