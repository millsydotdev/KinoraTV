// Only the decorative, wholly token-owned Appearance preset preview uses
// this write path. Never batch the shared document root or a foreign inline
// style owner. The existing live CSSOM remains the authority.
import { publishAppearanceTokens } from './theme'

export function publishAppearancePresetPreview(element: HTMLElement, tokens: Record<string, string>,
  previousOwned: ReadonlySet<string>): ReadonlySet<string> {
  const style = element.style
  const names = Object.keys(tokens)
  const nextOwned = new Set(names)
  const retired = [...previousOwned].filter(name => !nextOwned.has(name))
  const entries = Object.entries(tokens)
  // A repeated My Looks render has the same live declaration. Do not
  // enumerate CSSOM indexes: some engines rebuild the property list for
  // every item(i), which makes even an unchanged miniature palette costly.
  const matches = () => entries.every(([name, value]) => style.getPropertyValue(name) === value &&
    style.getPropertyPriority(name) === '')
  if (retired.length === 0 && matches()) return nextOwned

  // The complete set of possible owned names is known. Count the actual
  // nonempty named declarations instead of enumerating the whole CSSOM.
  // Equal counts prove there is no other inline declaration. Empty/unusual
  // declarations conservatively take the ordinary property path.
  const possibleOwned = new Set([...previousOwned, ...nextOwned])
  const presentOwned = [...possibleOwned].filter(name => style.getPropertyValue(name) !== '' ||
    style.getPropertyPriority(name) !== '').length
  const hasForeign = [...possibleOwned].some(name => !/^--[A-Za-z0-9-]+$/.test(name)) || style.length !== presentOwned
  // The source resolvers supply validated colors, fixed role names and
  // numeric material values. Fall back if serialization cannot be proven.
  const serializable = entries.every(([name, value]) => /^--[A-Za-z0-9-]+$/.test(name) &&
    value.length > 0 && !/[\\;{}\u0000-\u001f]/.test(value) && !value.includes('/*') &&
    !value.includes('*/') && !/!\s*important/i.test(value))
  if (serializable && !hasForeign) {
    // One synchronous CSSOM publication, before paint; still the complete
    // token inventory. Exact length also proves retired names are absent.
    style.cssText = entries.map(([name, value]) => `${name}: ${value};`).join(' ')
    if (style.length === entries.length && matches()) return nextOwned
  }
  // Foreign declarations are never rewritten. Remove only names previously
  // owned by this preview and publish through the ordinary property API.
  for (const name of retired) style.removeProperty(name)
  publishAppearanceTokens(element, tokens)
  return nextOwned
}
