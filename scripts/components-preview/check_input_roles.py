"""Input error ownership check for a qualified, isolated Playwright page.
Use the existing first-party Lab only, with external requests blocked by its runner.
This module never launches a browser or alters a style, token or validation state.
"""
import json
from pathlib import Path

from PIL import ImageColor


READ = """async field => {
  const box = field.closest('.ds-input-container');
  const alert = field.form.querySelector('[role="alert"]');
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(resolve));
  await Promise.all(box.getAnimations().map(a => a.finished));
  const bs = getComputedStyle(box), ink = getComputedStyle(alert);
  return {
    invalid: field.getAttribute('aria-invalid'),
    described: field.getAttribute('aria-describedby')?.split(/\\s+/).includes(alert.id),
    message: alert.textContent, focused: field.matches(':focus-visible'),
    within: box.matches(':focus-within'), forced: matchMedia('(forced-colors: active)').matches,
    errorToken: bs.getPropertyValue('--state-error').trim(),
    focusToken: ['--focus-color', '--focus', '--accent']
        .map(key => bs.getPropertyValue(key).trim()).find(Boolean),
    border: bs.borderTopColor, ink: ink.color, adjust: ink.forcedColorAdjust,
    input: field.getBoundingClientRect().toJSON(), alert: alert.getBoundingClientRect().toJSON()
  };
}"""


def check_input_roles(page, output: Path):
    """Use separate, fresh output directories for baseline and candidate."""
    output.mkdir(parents=True, exist_ok=False)
    page.goto("http://127.0.0.1:4201/prism-controls-lab.html?study=input", wait_until="domcontentloaded")
    page.set_viewport_size({"width": 320, "height": 844})
    study = page.locator('main[data-study="input"]')
    form = study.get_by_role("form", name="Local email sample", exact=True)
    email = form.get_by_role("textbox", name="Email", exact=True)
    seen = set()
    for theme in ("ocean-cyan", "light"):
        page.get_by_role("combobox", name="Lab theme", exact=True).select_option(theme)
        page.wait_for_function("t => document.documentElement.dataset.prismAppearanceChoice === t", arg=theme)
        email.fill("bad")
        email.press("Enter")
        alert = form.get_by_role("alert")
        alert.wait_for(state="visible")
        page.keyboard.press("Escape")  # Dismiss the native validation hint.
        focused = email.evaluate(READ)
        page.screenshot(path=output / f"{theme}-focused.png")
        page.keyboard.press("Tab")
        blurred = email.evaluate(READ)
        page.screenshot(path=output / f"{theme}-blurred.png")
        (output / f"{theme}.json").write_text(json.dumps([focused, blurred], indent=2) + "\n")

        assert focused["focused"] and not blurred["within"], (focused, blurred)
        for state in (focused, blurred):
            assert state["invalid"] == "true" and state["described"] and state["message"], state
            assert state["input"]["height"] >= 44 and state["alert"]["height"] > 0, state
            if state["forced"]:
                assert state["adjust"] == "auto", state
                continue
            # Compare the real computed colors with the live role, never a fixed
            # light/dark palette. Readability over the rendered surface is separate.
            error = ImageColor.getrgb(state["errorToken"])
            seen.add(error)
            expected = ImageColor.getrgb(state["focusToken"]) if state["within"] else error
            assert ImageColor.getrgb(state["ink"]) == error, state
            assert ImageColor.getrgb(state["border"]) == expected, state
        email.fill("review@example.invalid")
        alert.wait_for(state="detached")
        assert email.get_attribute("aria-invalid") == "false"
        assert not email.get_attribute("aria-describedby")
    if seen:
        assert len(seen) == 2, "The two real Looks did not exercise distinct error roles"
