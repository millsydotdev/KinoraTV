const colorNamedProperty = /color|background|border|shadow|fill|stroke|outline|caret|accent|filter|mask/
const semanticCustomProperty = /color|accent|surface|bg|text|line|focus|glass|material|ambient|shadow|scrim|glow|selection|progress|status|border|highlight/i
const transitionColor = /color|background|border|shadow|fill|stroke/i

// Only classify known blur-length values as non-colors. Unknown values remain
// visible to the review inventory, including var() references that could resolve
// to a color and custom properties whose names happen to contain "glass-blur".
const knownBlurLength = /^(?:0(?:\.0+)?(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|cm|mm|in|pt|pc)?|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|cm|mm|in|pt|pc)|var\(--material-blur-effective-global\)|calc\(var\(--material-blur-effective-global\)\s*\*\s*(?:\d+(?:\.\d+)?|\.\d+)\))$/i

export function isColorDeclaration(property, value) {
  const prop = property.toLowerCase()
  const isGlassBlurLength = /^--glass-blur(?:-|$)/i.test(prop) && knownBlurLength.test(value.trim())
  if (isGlassBlurLength) return false
  return colorNamedProperty.test(prop)
    || prop === 'color-scheme'
    || (prop === 'transition' && transitionColor.test(value))
    || (/^--/.test(prop) && semanticCustomProperty.test(prop))
}
