#!/usr/bin/env python3
"""Trusted-input, full-viewport evidence for pinned GlassSelect vs Delivery Select."""
import argparse
import hashlib
import json
import math
import subprocess
import sys
import traceback
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageChops

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
ORIGINS = {"official": "http://127.0.0.1:4202", "kinora": "http://127.0.0.1:4201"}
OPTIONS = ["Standard", "Express", "Same day", "Pickup (closed today)"]
STATES = ("closed", "open", "disabled-attempt", "express-selected", "reopened", "escape-closed")


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def rect_inside(rect, width, height):
    return (rect and all(math.isfinite(rect[k]) for k in ("x", "y", "width", "height"))
            and rect["width"] > 0 and rect["height"] > 0 and rect["x"] >= 0 and rect["y"] >= 0
            and rect["x"] + rect["width"] <= width and rect["y"] + rect["height"] <= height)


def changed_pixels(before, after, bounds):
    with Image.open(before) as a, Image.open(after) as b:
        assert a.size == b.size
        x, y, w, h = bounds
        delta = ImageChops.difference(a.crop((x, y, x + w, y + h)).convert("RGB"),
                                      b.crop((x, y, x + w, y + h)).convert("RGB"))
        return sum(max(pixel) >= 12 for pixel in delta.getdata())


def save_capture(page, out, side, state, viewport):
    path = out / f"{side}-{state}-viewport.png"
    page.screenshot(path=str(path), full_page=False, animations="allow")
    with Image.open(path) as image:
        assert image.size == tuple(viewport), f"full viewport changed: {image.size}"
        image.load()
    return {"path": path.name, "sha256": digest(path), "width": viewport[0], "height": viewport[1]}


def popup_diagnostic(page, trigger):
    """Read the actual post-click Select ownership and visibility on failure."""
    return page.evaluate("""trigger=>{
      const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
      const shown=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return e.isConnected&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0&&r.width>0&&r.height>0};
      const id=trigger.getAttribute('aria-controls'),controlled=id?document.getElementById(id):null;
      const describe=e=>({tag:e.tagName,id:e.id||null,role:e.getAttribute('role'),expanded:e.getAttribute('aria-expanded'),controls:e.getAttribute('aria-controls'),
        hidden:e.hidden,ariaHidden:e.getAttribute('aria-hidden'),display:getComputedStyle(e).display,visibility:getComputedStyle(e).visibility,
        opacity:getComputedStyle(e).opacity,visible:shown(e),rect:box(e)});
      const hit=(()=>{const r=trigger.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return e?{tag:e.tagName,id:e.id||null,role:e.getAttribute('role'),insideTrigger:e===trigger||trigger.contains(e)}:null})();
      return {trigger:describe(trigger),active:{tag:document.activeElement?.tagName,id:document.activeElement?.id||null,role:document.activeElement?.getAttribute('role')||null},
        controlled:controlled?describe(controlled):null,visibleListboxes:[...document.querySelectorAll('[role="listbox"]')].filter(shown).map(e=>({id:e.id||null,rect:box(e)})),
        visibleOptions:[...document.querySelectorAll('[role="option"]')].filter(shown).map(e=>({text:e.innerText?.trim()||'',id:e.id||null,disabled:e.getAttribute('aria-disabled'),rect:box(e)})),
        hit,scroll:[scrollX,scrollY],viewport:[innerWidth,innerHeight]};
    }""", trigger)


def select_side(browser, out, side, scheme, width, motion, run_id, attempt):
    height = 844 if width == 390 else 900
    forced = scheme == "forced"
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=1,
                                  color_scheme="light" if scheme == "forced" else scheme,
                                  forced_colors="active" if forced else "none",
                                  reduced_motion="reduce" if motion == "reduce" else "no-preference",
                                  service_workers="block", locale="en-GB")
    row = {"captures": {}, "functional": False, "blocked": [], "pageErrors": [], "steps": []}
    try:
        def route(request):
            origin = f"{urlparse(request.request.url).scheme}://{urlparse(request.request.url).netloc}"
            if origin in ORIGINS.values() or urlparse(request.request.url).scheme in ("data", "blob", "about"):
                request.continue_()
            else:
                row["blocked"].append(request.request.url)
                request.abort("blockedbyclient")
        context.route("**/*", route)
        page = context.new_page()
        page.on("pageerror", lambda error: row["pageErrors"].append(str(error)))
        if side == "official":
            context.add_init_script(f"localStorage.setItem('liquid-glass-theme','{scheme}')")
            url = ORIGINS[side] + "/docs/select"
        else:
            theme = "light" if scheme == "light" else "dark"
            url = ORIGINS[side] + f"/prism-controls-lab.html?study=component-parity&family=select&theme={theme}&state="
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        parsed_final = urlparse(page.url)
        if side == "official":
            assert parsed_final.path.rstrip("/").endswith("/docs/select"), f"unexpected official route: {page.url}"
        else:
            query = parse_qs(parsed_final.query)
            assert parsed_final.path.rstrip("/").endswith("/prism-controls-lab.html") and query.get("family") == ["select"], page.url
        trigger = page.get_by_role("combobox", name="Delivery", exact=True)
        trigger.wait_for(state="visible", timeout=30000)
        assert trigger.count() == 1
        trigger.evaluate("e=>e.dataset.stockCaptureSelect='true'")
        if side == "kinora":
            assert page.locator('main[data-parity-family="select"][data-parity-specimen="glass-select-basic"]').count() == 1
        row["route"] = {"url": page.url, "side": side, "scheme": scheme, "forcedColors": forced, "motion": motion}
        media = page.evaluate("({forced:matchMedia('(forced-colors: active)').matches,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches})")
        assert media == {"forced": forced, "reduced": motion == "reduce"}, media
        row["route"]["observedMedia"] = media
        row["captures"]["closed"] = save_capture(page, out, side, "closed", (width, height))

        trigger.click()
        listbox = page.get_by_role("listbox")
        try:
            listbox.wait_for(state="visible", timeout=12000)
        except Exception:
            try:
                row["openDiagnostic"] = popup_diagnostic(page, trigger)
            except Exception as diagnostic_error:
                row["openDiagnosticError"] = repr(diagnostic_error)
            raise
        assert listbox.count() == 1, "expected one current Select listbox"
        options = listbox.get_by_role("option")
        options.first.wait_for(state="visible", timeout=12000)
        labels = [text.strip() for text in options.all_text_contents()]
        assert labels == OPTIONS, labels
        disabled = listbox.get_by_role("option", name=OPTIONS[3], exact=True)
        assert disabled.is_disabled(), "Pickup must remain disabled"
        viewport = page.evaluate("({width:innerWidth,height:innerHeight,docWidth:document.documentElement.scrollWidth})")
        popup = listbox.bounding_box()
        assert viewport == {"width": width, "height": height, "docWidth": width}, viewport
        assert rect_inside(popup, width, height), popup
        row["openGeometry"] = {"viewport": viewport, "popup": popup, "trigger": trigger.bounding_box(), "optionLabels": labels}
        row["captures"]["open"] = save_capture(page, out, side, "open", (width, height))
        row["steps"].append("trusted-open")

        disabled_box = disabled.bounding_box()
        assert rect_inside(disabled_box, width, height), disabled_box
        page.mouse.click(disabled_box["x"] + disabled_box["width"] / 2,
                         disabled_box["y"] + disabled_box["height"] / 2)
        assert trigger.get_attribute("aria-expanded") == "true", "disabled pointer attempt closed the list"
        assert "Choose a speed" in trigger.inner_text(), "disabled Pickup changed selected value"
        row["steps"].append("disabled-pointer-refused")
        row["captures"]["disabled-attempt"] = save_capture(page, out, side, "disabled-attempt", (width, height))

        page.keyboard.press("Escape")
        assert trigger.get_attribute("aria-expanded") == "false"
        assert trigger.evaluate("e=>e===document.activeElement"), "Escape did not restore trigger focus"
        trigger.press("e")
        assert trigger.get_attribute("aria-expanded") == "true", "typeahead did not open list"
        active_id = trigger.get_attribute("aria-activedescendant")
        assert active_id, "typeahead did not publish an actual active option"
        active_text = page.evaluate("id => document.getElementById(id)?.innerText", active_id)
        assert active_text and active_text.strip() == "Express", active_text
        page.keyboard.press("Enter")
        page.wait_for_function("() => { const e=document.querySelector('[data-stock-capture-select]'); return e?.getAttribute('aria-expanded') === 'false' && e?.innerText.includes('Express') }")
        assert trigger.evaluate("e=>e===document.activeElement"), "selection did not restore native trigger focus"
        row["steps"].append("trusted-typeahead-enter-express")
        row["captures"]["express-selected"] = save_capture(page, out, side, "express-selected", (width, height))

        trigger.press("Space")
        listbox.wait_for(state="visible", timeout=12000)
        assert "Express" in trigger.inner_text()
        row["captures"]["reopened"] = save_capture(page, out, side, "reopened", (width, height))
        page.keyboard.press("Escape")
        assert trigger.get_attribute("aria-expanded") == "false"
        assert trigger.evaluate("e=>e===document.activeElement")
        row["steps"].append("escape-close-retains-selected-value-and-focus")
        row["captures"]["escape-closed"] = save_capture(page, out, side, "escape-closed", (width, height))

        before = out / f"{side}-closed-viewport.png"
        opened = out / f"{side}-open-viewport.png"
        popup = row["openGeometry"]["popup"]
        bounds = (math.floor(popup["x"]), math.floor(popup["y"]),
                  math.ceil(popup["width"]), math.ceil(popup["height"]))
        row["openPaintChangePixels"] = changed_pixels(before, opened, bounds)
        row["openPaintChangeThreshold"] = max(64, bounds[2] * bounds[3] // 50)
        assert row["openPaintChangePixels"] > row["openPaintChangeThreshold"], row
        row["functional"] = True
    except Exception as error:
        row["failure"] = repr(error)
        row["traceback"] = traceback.format_exc(limit=8)
    finally:
        context.close()
    return row


def run(args):
    from playwright.sync_api import sync_playwright
    if args.official_sha != UPSTREAM or subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() != args.kinora_sha:
        raise SystemExit("capture source identity mismatch")
    if subprocess.check_output(["git", "-C", ".comparison-reference", "rev-parse", "HEAD"], text=True).strip() != UPSTREAM:
        raise SystemExit("pinned official checkout mismatch")
    out = Path(args.output); out.mkdir(parents=True, exist_ok=True)
    report = {"classification": "Independent stock Select interaction and full-viewport evidence; no visual superiority claim",
              "officialSha": UPSTREAM, "kinoraSha": args.kinora_sha, "runId": args.run_id,
              "runAttempt": args.run_attempt, "scheme": args.scheme, "width": args.width,
              "motion": args.motion, "sides": {}}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for side in ("official", "kinora"):
            report["sides"][side] = select_side(browser, out, side, args.scheme, args.width,
                                                args.motion, args.run_id, args.run_attempt)
        browser.close()
    report["passed"] = all(value["functional"] and not value["pageErrors"] and not value["blocked"] for value in report["sides"].values())
    report["complete"] = all(set(value["captures"]) == set(STATES) for value in report["sides"].values())
    path = out / "select-stock-comparison-report.json"
    path.write_text(json.dumps(report, indent=2) + "\n")
    if not report["passed"] or not report["complete"]:
        raise SystemExit(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True)
    parser.add_argument("--official-sha", required=True)
    parser.add_argument("--kinora-sha", required=True)
    parser.add_argument("--scheme", choices=("light", "dark", "forced"), required=True)
    parser.add_argument("--width", type=int, choices=(390, 1440), required=True)
    parser.add_argument("--motion", choices=("normal", "reduce"), required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--run-attempt", required=True)
    args = parser.parse_args()
    run(args)


if __name__ == "__main__":
    main()
