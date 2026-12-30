#!/usr/bin/env python3
"""Trusted-input and full-viewport capture for pinned GlassSearch vs first-party search."""
import argparse
import hashlib
import json
import subprocess
import traceback
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageChops

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
ORIGINS = {"official": "http://127.0.0.1:4202", "kinora": "http://127.0.0.1:4201"}
EXPECTED_RESULTS = {
    # The pinned official demo sets limit=3. For "n", its ranked visible
    # results are Notes, Nawawi forty hadith.pdf, and New note. Night mode is
    # a fourth matching action and is correctly outside the rendered limit.
    "official": ("Notes", "Nawawi forty hadith.pdf", "New note"),
    "kinora": ("Night Lines", "Night mode", "Night listening list"),
}


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def capture(page, out, side, state, viewport):
    path = out / f"{side}-{state}-viewport.png"
    page.screenshot(path=str(path), full_page=False, animations="allow")
    with Image.open(path) as image:
        assert image.size == tuple(viewport), f"viewport changed: {image.size}"
        image.load()
    return {"path": path.name, "sha256": digest(path), "width": viewport[0], "height": viewport[1]}


def positive_rect(rect, width, height):
    return (rect and all(isinstance(rect.get(key), (int, float)) for key in ("x", "y", "width", "height"))
            and rect["x"] >= 0 and rect["y"] >= 0 and rect["width"] > 0 and rect["height"] > 0
            and rect["x"] + rect["width"] <= width and rect["y"] + rect["height"] <= height)


def missing_results(expected, labels):
    return [needle for needle in expected if not any(needle in label for label in labels)]


def changed_pixels(before, after, bounds):
    with Image.open(before) as a, Image.open(after) as b:
        assert a.size == b.size
        x, y, width, height = bounds
        delta = ImageChops.difference(a.crop((x, y, x + width, y + height)).convert("RGB"),
                                      b.crop((x, y, x + width, y + height)).convert("RGB"))
        return sum(max(pixel) >= 12 for pixel in delta.getdata())


def compare_side(browser, out, side, scheme, width, motion):
    height = 844 if width == 390 else 900
    forced = scheme == "forced"
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=1,
        color_scheme="light" if forced else scheme, forced_colors="active" if forced else "none",
        reduced_motion="reduce" if motion == "reduce" else "no-preference", service_workers="block", locale="en-GB")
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
            url = ORIGINS[side] + "/docs/search"
        else:
            theme = "light" if scheme == "light" else "kinora-default"
            url = ORIGINS[side] + f"/prism-controls-lab.html?study=component-parity&family=search&theme={theme}"
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        parsed_final = urlparse(page.url)
        if side == "official":
            assert parsed_final.path.rstrip("/").endswith("/docs/search"), f"unexpected official route: {page.url}"
        else:
            query = parse_qs(parsed_final.query)
            assert parsed_final.path.rstrip("/").endswith("/prism-controls-lab.html") and query.get("family") == ["search"], page.url
        page.evaluate("document.fonts.ready")
        field = (page.get_by_role("combobox", name="Search", exact=True) if side == "kinora"
                 else page.get_by_label("Search", exact=True))
        field.wait_for(state="visible", timeout=30000)
        assert field.count() == 1
        field.evaluate("e=>e.dataset.stockCaptureSearch='true'")
        field.evaluate("e=>{globalThis.__searchCaptureInputEvents=[];e.addEventListener('input',event=>globalThis.__searchCaptureInputEvents.push({trusted:event.isTrusted,value:e.value}),true)}")
        if side == "kinora":
            assert page.locator('main[data-parity-family="search"][data-parity-specimen="glass-search-basic"]').count() == 1
        row["route"] = {"url": page.url, "side": side, "scheme": scheme, "forcedColors": forced,
                        "motion": motion, "networkPolicy": "loopback-only; no service workers"}
        media = page.evaluate("({forced:matchMedia('(forced-colors: active)').matches,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches})")
        assert media == {"forced": forced, "reduced": motion == "reduce"}, media
        row["route"]["observedMedia"] = media
        row["captures"]["closed"] = capture(page, out, side, "closed", (width, height))

        field.press_sequentially("n")
        options = page.get_by_role("option")
        options.first.wait_for(state="visible", timeout=12000)
        page.wait_for_timeout(800)
        labels = [text.strip() for text in options.all_text_contents()]
        assert labels, "query produced no searchable options"
        expected = EXPECTED_RESULTS[side]
        missing = missing_results(expected, labels)
        assert not missing, {"missingPinnedResults": missing, "visibleOptions": labels}
        input_events = field.evaluate("()=>globalThis.__searchCaptureInputEvents||[]")
        assert any(event["trusted"] and event["value"] == "n" for event in input_events), input_events
        field_box = field.bounding_box()
        listbox = page.get_by_role("listbox")
        assert listbox.count() == 1, "expected one visible Search result listbox"
        result_box = listbox.bounding_box()
        viewport = page.evaluate("({width:innerWidth,height:innerHeight,docWidth:document.documentElement.scrollWidth})")
        assert viewport == {"width": width, "height": height, "docWidth": width}, viewport
        assert positive_rect(field_box, width, height) and positive_rect(result_box, width, height), {"field": field_box, "results": result_box}
        row["queryEvidence"] = {"query": "n", "visibleOptions": labels, "field": field_box, "results": result_box, "viewport": viewport}
        row["nativeInputEvents"] = input_events
        row["captures"]["query-results"] = capture(page, out, side, "query-results", (width, height))
        field_bounds = (int(field_box["x"]), int(field_box["y"]), max(1, int(field_box["width"])), max(1, int(field_box["height"])))
        before = out / f"{side}-closed-viewport.png"
        opened = out / f"{side}-query-results-viewport.png"
        row["fieldPaintChangePixels"] = changed_pixels(before, opened, field_bounds)
        row["fieldPaintChangeThreshold"] = max(8, field_bounds[2] * field_bounds[3] // 100)
        assert row["fieldPaintChangePixels"] > row["fieldPaintChangeThreshold"], row
        row["steps"].append("trusted-type-local-layered-query")

        # Exercise native keyboard selection and the first-party/reference action contract.
        field.press("ArrowDown")
        field.press("Enter")
        if side == "official":
            page.wait_for_function("() => document.querySelector('[data-stock-capture-search]')?.value === ''")
        else:
            page.wait_for_function("() => { const e=document.querySelector('[data-stock-capture-search]'); return e?.value === '' && e?.getAttribute('aria-expanded') === 'false' }")
        assert field.evaluate("e=>e===document.activeElement"), "selection did not retain native input focus"
        row["captures"]["keyboard-selected"] = capture(page, out, side, "keyboard-selected", (width, height))
        row["steps"].append("trusted-arrow-enter-select-and-focus")

        field.press_sequentially("n")
        options.first.wait_for(state="visible", timeout=12000)
        page.keyboard.press("Escape")
        page.wait_for_function("() => document.querySelector('[data-stock-capture-search]')?.value === ''")
        row["captures"]["escape-cleared"] = capture(page, out, side, "escape-cleared", (width, height))
        row["steps"].append("trusted-escape-clears-query")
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
    report = {"classification": "Independent layered Search interaction and full-viewport evidence; no visual parity claim",
              "officialSha": UPSTREAM, "officialDemoBlob": "35eda8947a25238d3cdfda6a28b05df3aaed341b",
              "kinoraSha": args.kinora_sha, "runId": args.run_id, "runAttempt": args.run_attempt,
              "scheme": args.scheme, "width": args.width, "motion": args.motion, "sides": {}}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for side in ("official", "kinora"):
            report["sides"][side] = compare_side(browser, out, side, args.scheme, args.width, args.motion)
        browser.close()
    report["passed"] = all(value["functional"] and not value["pageErrors"] and not value["blocked"] for value in report["sides"].values())
    report["complete"] = all(set(value["captures"]) == {"closed", "query-results", "keyboard-selected", "escape-cleared"} for value in report["sides"].values())
    path = out / "search-stock-comparison-report.json"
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
    run(parser.parse_args())


if __name__ == "__main__":
    main()
