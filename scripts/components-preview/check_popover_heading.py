"""Run check_popover_headings(page, output) on the qualified runner's isolated
loopback-only Playwright page. No replacement markup, style injection or browser
launch. Keep viewport frames so alignment can also be checked visually.
"""
import json
from pathlib import Path


# Range bounds follow the actual typeset text, independent of heading padding
# and margins. Use the first line so wrapped titles cannot drag Close downward.
MEASURE = """async panel => {
  await document.fonts.ready;
  await Promise.all(panel.getAnimations().map(a => a.finished));
  const header = panel.querySelector('.kp-popover-content > header');
  const title = header.querySelector('h2');
  const close = header.querySelector('button');
  const range = document.createRange();
  range.selectNodeContents(title);
  const lines = Array.from(range.getClientRects(), r => r.toJSON()).filter(r => r.width > 0);
  const target = close.getBoundingClientRect();
  const labelRange = document.createRange();
  labelRange.selectNodeContents(close);
  const label = labelRange.getBoundingClientRect();
  const hit = document.elementFromPoint(target.x + target.width/2, target.y + target.height/2);
  return {lines, target:target.toJSON(), label:label.toJSON(), closeText:close.textContent.trim(), hit:close.contains(hit),
    title: title.textContent, labelOwner:panel.getAttribute('aria-labelledby') === title.id,
    margin:getComputedStyle(title).marginBlockStart, theme:document.documentElement.dataset.prismAppearanceChoice,
    overflow:panel.scrollWidth - panel.clientWidth, viewport:[innerWidth,innerHeight]};
}"""


def check_popover_headings(page, output: Path):
    """Use a fresh output directory for each real before/after arm."""
    output.mkdir(parents=True, exist_ok=False)
    page.goto("http://127.0.0.1:4201/prism-controls-lab.html", wait_until="domcontentloaded")
    misaligned = []
    # 216px is a deliberate wrap stress case, separate from the two review widths.
    for width, theme in [(320, "ocean-cyan"), (1440, "light"), (216, "ocean-cyan")]:
        page.set_viewport_size({"width": width, "height": 900})
        page.get_by_role("combobox", name="Lab theme", exact=True).select_option(theme)
        page.get_by_role("combobox", name="Material tier", exact=True).select_option("solid")
        page.wait_for_function("""theme => document.documentElement.dataset.prismAppearanceChoice === theme
            && document.documentElement.dataset.materialTier === 'solid'""", arg=theme)
        for sample, opener, title, action in [
            ("popover", "Show sample options", "Playback options", "Remember"),
            ("popover-reminder-comparison", "Remind me", "Remind me", "In an hour"),
        ]:
            card = page.locator(f'[data-sample="{sample}"]')
            trigger = card.get_by_role("button", name=opener, exact=True)
            trigger.evaluate("e => e.scrollIntoView({block:'center', behavior:'instant'})")
            trigger.press("Enter")
            panel = card.get_by_role("dialog", name=title, exact=True)
            first = panel.get_by_role("button", name=action, exact=True)
            first.wait_for(state="visible")
            assert first.evaluate("e => document.activeElement === e")
            row = panel.evaluate(MEASURE)
            stem = output / f"{width}-{sample}"
            stem.with_suffix(".json").write_text(json.dumps(row, indent=2) + "\n")
            page.screenshot(path=stem.with_suffix(".png"))
            assert row["title"] == title and row["labelOwner"] and row["theme"] == theme, row
            target, label, lines = row["target"], row["label"], row["lines"]
            assert lines and row["hit"] and row["overflow"] <= 0, row
            assert min(target["width"], target["height"]) >= 44, row
            assert row["closeText"] == "Close" and label["width"] > 0 and label["height"] > 0, row
            assert target["left"] <= label["left"] < label["right"] <= target["right"], row
            assert target["top"] <= label["top"] < label["bottom"] <= target["bottom"], row
            assert target["left"] >= 0 and target["right"] <= width, row
            assert target["top"] >= 0 and target["bottom"] <= row["viewport"][1], row
            assert all(line["left"] >= 0 and line["right"] <= target["left"] for line in lines), row
            if width == 216 and sample == "popover":
                assert len(lines) > 1, row
            # Font ink and line boxes differ slightly. A half-line offset fails.
            label_y = label["top"] + label["height"] / 2
            offset = lines[0]["top"] + lines[0]["height"] / 2 - label_y
            if abs(offset) > 2:
                misaligned.append((stem.name, offset))
            assert abs(target["top"] + target["height"] / 2 - label_y) <= 1, row
            if sample == "popover":
                page.keyboard.press("Escape")
            else:
                close = panel.get_by_role("button", name="Close popover", exact=True)
                page.keyboard.press("Shift+Tab")
                assert close.evaluate("e => document.activeElement === e")
                page.keyboard.press("Enter")
            card.locator(".kp-popover-panel").wait_for(state="detached")
            assert trigger.evaluate("e => e === document.activeElement && e.getAttribute('aria-expanded') === 'false'")
    assert not misaligned, misaligned
