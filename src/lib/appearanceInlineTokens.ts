/** Apply generated appearance tokens without publishing an intermediate style for every token. */
export function applyInlineAppearanceTokens(el: HTMLElement, tokens: Record<string, string>) {
  const style = el.style
  const original = style.cssText
  const update = (target: CSSStyleDeclaration) => {
    let changed = false
    for (const [name, value] of Object.entries(tokens)) {
      if (target.getPropertyValue(name) === value.trim() && target.getPropertyPriority(name) === '') continue
      target.setProperty(name, value)
      changed = true
    }
    return changed
  }
  try {
    // Use the browser's real CSS parser on an unattached declaration. This preserves
    // unrelated declarations and priorities (including complex custom values),
    // without repeatedly serializing the live document's inline style attribute.
    const sheet = new CSSStyleSheet()
    sheet.insertRule(':root {}', 0)
    const draft = (sheet.cssRules[0] as CSSStyleRule).style
    draft.cssText = original
    if (update(draft)) style.cssText = draft.cssText
  } catch {
    // Older embedded engines may not expose constructable stylesheets.
    update(style)
  }
}
