import { appearanceLookSettings, loadAppearanceLooks, saveAppearanceLooks, type AppearanceLookSettings } from '../../lib/appearanceLooks'
import { resolveGeometry } from '../../lib/geometry'
import { readMaterialEnvironment, resolveMaterial, type MaterialTier } from '../../lib/material'
import { resolveMotion } from '../../lib/motion'
import { applyThemeTokensToElement, THEME_PRESETS } from '../../lib/theme'
import { resolveTypography } from '../../lib/typography'
import { defaultPrefs } from '../../state/store'

const labStorageBody = new Map<string, string>()
const labStorage = {
  getItem: (key: string) => labStorageBody.get(key) ?? null,
  setItem: (key: string, value: string) => { labStorageBody.set(key, value) },
}
const labProfile = 'prism-demo-profile'
const sampleLook = appearanceLookSettings({
  ...defaultPrefs,
  accent: 'custom',
  customAccent: '#9561d7',
})
// Exercise the real profile-keyed My Looks serialization in an isolated memory store,
// with no new preference keys or reads/writes to the user's browser/profile storage.
saveAppearanceLooks(labStorage, labProfile, [{
  id: 'look-prism-example', name: 'Purple sample My Look', createdAt: 1, updatedAt: 1, settings: sampleLook,
}])
const ownLook = loadAppearanceLooks(labStorage, labProfile).looks[0]
if (!ownLook || loadAppearanceLooks(labStorage, 'other-profile').looks.length !== 0) {
  throw new Error('Isolated My Look lab validation failed')
}
const fallback = appearanceLookSettings(defaultPrefs)

export const labAppearanceChoices = [
  ...THEME_PRESETS.filter(preset => preset.id === 'dim-charcoal' || preset.id === 'midnight-slate')
    .map(preset => ({
      id: preset.id,
      label: preset.name,
      settings: { ...fallback, theme: preset.theme, themeMode: preset.theme, accent: preset.accent, customAccent: preset.accentHex },
    })),
  { id: 'light', label: 'Light mode', settings: { ...fallback, theme: 'light', themeMode: 'light' } as AppearanceLookSettings },
  { id: 'saved-look', label: ownLook.name, settings: ownLook.settings },
]

export function resolveLabAppearance(root: HTMLElement, choice: string, tier: MaterialTier, reduceTransparency: boolean) {
  const setting = labAppearanceChoices.find(value => value.id === choice)?.settings ?? fallback
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  applyThemeTokensToElement(root, setting.theme, setting.accent, setting.customAccent, setting.appearance, setting.themeMode, dark ? 'dark' : 'light')
  const environment = readMaterialEnvironment(reduceTransparency)
  const material = resolveMaterial({ ...setting.material, values: { ...setting.material.values, tier } }, environment)
  const geometry = resolveGeometry(setting.geometry)
  const text = resolveTypography(setting.typography, defaultPrefs.textSize)
  const motion = resolveMotion(setting.motion, {
    reduceMotion: defaultPrefs.reduceMotion,
    animatedTransitions: defaultPrefs.animatedTransitions,
    systemReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  })
  root.dataset.transparency = environment.reducedTransparency ? 'reduced' : 'full'
  root.dataset.materialStyle = material.requested.blur > 0 && material.requested.tier !== 'solid' ? 'optical' : 'solid'
  root.dataset.materialTier = material.effective.tier
  root.dataset.materialCapability = !environment.backdropFilterSupported ? 'unsupported' : material.effective.tier === 'solid' ? 'solid' : 'backdrop'
  root.dataset.materialAccessibilityFallback = environment.reducedTransparency || environment.forcedColors || environment.increasedContrast ? 'active' : 'inactive'
  root.dataset.motion = motion.reduced ? 'reduce' : motion.intensity
  root.dataset.geometryPreset = geometry.config.preset
  root.dataset.typographyDensity = text.config.density
  for (const tokens of [material.tokens, geometry.tokens, text.tokens, motion.tokens]) {
    for (const [key, value] of Object.entries(tokens)) root.style.setProperty(key, value)
  }
}
