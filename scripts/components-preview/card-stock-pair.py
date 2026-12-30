#!/usr/bin/env python3
"""Capture the pinned weather/calendar Card beside Kinora's real stock Card fixture.

This is an evidence collector only. It records exact source roles, content,
geometry and live optical readiness; it never turns source or pixel similarity
into an automatic parity pass.
"""
import argparse
from datetime import datetime
from pathlib import Path
import json
import subprocess
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

REFERENCE = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
KINORA_ROUTE = "/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-basic&theme=dark&tier=full"
SOURCES = {
    "reference": {"origin": "http://127.0.0.1:4202", "route": "/light-lab", "specimen": "pinned live weather and responsive calendar Card"},
    "kinora": {"origin": "http://127.0.0.1:4201", "route": KINORA_ROUTE, "specimen": "DEV-only stock glass-card-basic weather and calendar Cards"},
}
ROLES = ("weather", "events")
WEATHER = ["Istanbul", "16°", "Cloudy", "H:19° L:15°"]
EVENTS = [["Design review", "10:00 · Studio"], ["Team standup", "14:30 · Room 4"]]


def candidate_tree(repo: Path) -> str:
    return subprocess.check_output(["git", "-C", str(repo), "write-tree"], text=True).strip()


def route_origin(side: str) -> str:
    return SOURCES[side]["origin"] + SOURCES[side]["route"]


def normalize(text: str) -> str:
    return " ".join(text.split())


def validate_records(records: dict, viewport: tuple[int, int], today: tuple[str, str]) -> None:
    assert set(records) == {"reference", "kinora"}
    expected_weather = WEATHER
    expected_events = [*today, *(item for event in EVENTS for item in event)]
    for side, record in records.items():
        assert record["viewport"] == list(viewport)
        assert record["specimen"] == SOURCES[side]["specimen"]
        assert [card["role"] for card in record["cards"]] == list(ROLES)
        assert [card["text"] for card in record["cards"]] == [expected_weather, expected_events]
        assert [card["size"] for card in record["cards"]] == [[176, 176], [256, 176]]
        assert record["cards"][0]["ready"] and record["cards"][1]["ready"], "both actual optical surfaces must be ready"
        assert record["cards"][0]["interactive"] is False and record["cards"][1]["interactive"] is False
    for role_index in range(2):
        assert records["reference"]["cards"][role_index]["text"] == records["kinora"]["cards"][role_index]["text"]
    for side in records:
        weather, events = records[side]["cards"]
        gap = events["rect"]["left"] - weather["rect"]["right"]
        assert abs(gap - 20) <= 0.5, f"{side} Card spacing differs from pinned 20px gap"


def run_side(browser, side: str, out: Path, viewport: tuple[int, int]) -> dict:
    source = SOURCES[side]
    context = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, device_scale_factor=1,
                                  color_scheme="dark", forced_colors="none", reduced_motion="no-preference",
                                  locale="en-GB", timezone_id="Europe/London", service_workers="block")
    origin = urlparse(source["origin"])
    blocked = []
    def local_only(route):
        url = urlparse(route.request.url)
        if f"{url.scheme}://{url.netloc}" == source["origin"] or url.scheme in ("data", "blob", "about"):
            route.continue_()
        else:
            blocked.append(route.request.url)
            route.abort("blockedbyclient")
    context.route("**/*", local_only)
    def local_websocket(socket):
        url = urlparse(socket.url)
        if url.scheme == "ws" and url.netloc == origin.netloc:
            socket.connect_to_server()
        else:
            blocked.append(socket.url)
            socket.close(code=1008, reason="external forbidden")
    context.route_web_socket("**/*", local_websocket)
    if side == "reference":
        context.add_init_script("localStorage.setItem('liquid-glass-theme','dark')")
    page = context.new_page()
    page.goto(route_origin(side), wait_until="domcontentloaded", timeout=60_000)
    page.evaluate("() => document.fonts.ready")
    if side == "reference":
        stage = page.locator("section").filter(has=page.get_by_role("heading", name="Card", exact=True))
        cards = stage.locator("[data-bleed] > [data-glass-host]")
    else:
        stage = page.locator('[data-card-parity-benchmark][data-parity-specimen="glass-card-basic"]')
        cards = stage.locator('[data-card-role="weather"], [data-card-role="events"]')
    assert stage.count() == 1 and cards.count() == 2, f"{side} stock Card fixture is not uniquely mounted"
    expected_date = page.evaluate("""() => {
      const now = new Date();
      return [now.toLocaleDateString(undefined, { weekday: 'long' }), String(now.getDate())];
    }""")
    page.wait_for_function("""({card, side, expected}) => {
      const selector = side === 'reference' ? 'p' : '.kp-parity-events-heading p';
      const labels = [...card.querySelectorAll(selector)].map(node => node.innerText.trim());
      return labels[0] === expected[0] && labels[1] === expected[1];
    }""", arg={"card": cards.nth(1).element_handle(), "side": side, "expected": expected_date}, timeout=15_000)
    page.wait_for_function("""({side, cards}) => cards.every(card => side === 'reference'
      ? card.hasAttribute('data-glass-ready')
      : !!card.querySelector('canvas[data-optical-ready]'))""", arg={"side": side, "cards": cards.element_handles()}, timeout=45_000)
    page.wait_for_timeout(200)
    result = {"specimen": source["specimen"], "viewport": list(viewport), "cards": [], "blockedRequests": blocked}
    for index, role in enumerate(ROLES):
        card = cards.nth(index)
        info = card.evaluate("""(el, p) => {
          const r=el.getBoundingClientRect(), style=getComputedStyle(el);
          const text=n=>n.map(x=>x.innerText.trim());
          const weather=p.side==='reference' ? el.querySelectorAll('p') : el.querySelectorAll('.kp-parity-weather-top p,.kp-parity-weather-bottom p');
          const events=p.side==='reference' ? el.querySelectorAll('p,strong,small') : el.querySelectorAll('.kp-parity-events-heading p,.kp-parity-events-list strong,.kp-parity-events-list small');
          const content=p.role==='weather' ? text(weather) : text(events);
          const surface=p.side==='reference' ? el : el.querySelector('canvas[data-optical-ready]');
          return {role:p.role,text:content,rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},size:[r.width,r.height],
            ready:p.side==='reference'?el.hasAttribute('data-glass-ready'):!!surface,
            interactive:el.matches('button,a,input,[role=button],[role=link]')||el.tabIndex>=0,
            render:{background:style.backgroundColor,border:style.borderColor,shadow:style.boxShadow,filter:style.backdropFilter},
            opticalDiagnostic:p.side==='kinora'?surface?.dataset.opticalDiagnostic??null:null};
        }""", {"side": side, "role": role})
        result["cards"].append(info)
        box = info["rect"]
        page.screenshot(path=str(out / f"{side}-{role}.png"), clip={"x": box["left"], "y": box["top"],
                      "width": box["right"] - box["left"], "height": box["bottom"] - box["top"]}, animations="allow")
    context.close()
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reference-root", type=Path, required=True)
    parser.add_argument("--reference-sha", required=True)
    parser.add_argument("--kinora-root", type=Path, required=True)
    parser.add_argument("--kinora-tree", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    assert args.reference_sha == REFERENCE
    actual_reference = subprocess.check_output(["git", "-C", str(args.reference_root), "rev-parse", "HEAD"], text=True).strip()
    assert actual_reference == REFERENCE
    assert candidate_tree(args.kinora_root) == args.kinora_tree
    assert subprocess.check_output(["git", "-C", str(args.kinora_root), "diff", "--quiet"], stderr=subprocess.DEVNULL) == b""
    assert not subprocess.check_output(["git", "-C", str(args.kinora_root), "ls-files", "--others", "--exclude-standard"], text=True).strip()
    args.output.mkdir(parents=True, exist_ok=False)
    from playwright.sync_api import sync_playwright
    viewport = (1440, 900)
    today = datetime.now(ZoneInfo("Europe/London"))
    date_label = (today.strftime("%A"), str(today.day))
    records = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, chromium_sandbox=True, timeout=25_000)
        for side in ("reference", "kinora"):
            records[side] = run_side(browser, side, args.output, viewport)
        browser.close()
    validate_records(records, viewport, date_label)
    report = {"referenceCommit": REFERENCE, "kinoraTree": args.kinora_tree, "viewport": viewport,
              "dateTimeZone": "Europe/London", "records": records,
              "status": "actual stock-to-stock captures ready for independent review; no automatic parity signoff"}
    (args.output / "card-stock-pair.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
