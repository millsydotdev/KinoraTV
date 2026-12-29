import { appearanceLookSettings, loadAppearanceLooks, saveAppearanceLooks, type AppearanceLookSettings } from '../../lib/appearanceLooks'
import { resolveGeometry } from '../../lib/geometry'
import { classicMaterial, defaultSpatialMaterial, readMaterialEnvironment, resolveMaterial, publishMaterialRoleDatasets, materialPresetValues, type MaterialPreset, type MaterialSurface, type MaterialTier } from '../../lib/material'
import { resolveMotion } from '../../lib/motion'
import { applyThemeTokensToElement, THEME_PRESETS, type AppearanceConfig } from '../../lib/theme'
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
// Default preview is the existing Spatial Glass appearance. Warm amber
// remains available via the explicitly selected Dim Graphite preset.
export const LAB_DEFAULT_APPEARANCE='spatial-glass' as const
export const labCustomDefaults = {accent: '#9561d7', roleOverrides: {navigationSelection: .12, navigationIcons: .8, primaryActions: .45, contentSelection: .65, progress: .55, sliders: .25, focus: .4} as AppearanceConfig['roleOverrides'], contentTier: 'solid' as MaterialTier | 'inherit', contentBlur:null as number|null, materialPreset:'spatial' as MaterialPreset, surfaceTiers:{} as Partial<Record<MaterialSurface,MaterialTier>>}
export type LabCustomAppearance = {accent: string; roleOverrides: AppearanceConfig['roleOverrides']; contentTier: MaterialTier | 'inherit'; contentBlur:number|null; materialPreset:MaterialPreset; surfaceTiers:Partial<Record<MaterialSurface,MaterialTier>>}

export const labAppearanceChoices = [
  ...THEME_PRESETS.map(preset => ({
    id: preset.id,
    label: preset.name,
    settings: {
      ...fallback, theme: preset.theme, themeMode: preset.theme, accent: preset.accent, customAccent: preset.accentHex,
      appearance: preset.profile === 'spatial' ? fallback.appearance : { ...fallback.appearance, accentDistribution: 'balanced' as const,
        accentIntensity: preset.glowIntensity, secondaryAccentMode: 'inherited' as const, secondaryAccent: null, environmentTint: null, roleOverrides: {} },
      material: preset.profile === 'classic' ? classicMaterial : preset.profile === 'spatial' ? defaultSpatialMaterial : fallback.material,
    },
  })),
  { id: 'light', label: 'Light mode', settings: { ...fallback, theme: 'light', themeMode: 'light' } as AppearanceLookSettings },
  { id: 'saved-look', label: ownLook.name, settings: ownLook.settings },
  { id: 'custom-roles', label: 'Custom roles and material', settings: { ...ownLook.settings, appearance: { ...ownLook.settings.appearance, accentDistribution: 'custom', accentIntensity: .75, secondaryAccentMode: 'custom', secondaryAccent: '#35b5a3', environmentTint: '#4c325e', roleOverrides: labCustomDefaults.roleOverrides } } as AppearanceLookSettings },
]

/** Build the exact effective Lab material input independently of style publication. */
export function labMaterialForChoice(chosen:AppearanceLookSettings,choice:string,tier:MaterialTier,custom:LabCustomAppearance,contentOpticalStudy=false){
  // The Lab never writes user prefs. Exercise the same current role resolver
  // with an editable authored variant and one optional per-surface tier.
  const surfaces = { ...chosen.material.surfaces }
  if(choice==='custom-roles'){
    const content = { ...surfaces.content }
    if(custom.contentTier==='inherit')delete content.tier
    else content.tier=custom.contentTier
    // Explicit Lab Appearance override; inherited Dense content stays unsampled.
    if(custom.contentBlur===null)delete content.blur
    else content.blur=custom.contentBlur
    if(Object.keys(content).length)surfaces.content=content
    else delete surfaces.content
    for(const [surface,tier] of Object.entries(custom.surfaceTiers) as [MaterialSurface,MaterialTier][]){
      if(surface!=='content')surfaces[surface]={...surfaces[surface],tier}
    }
    return {preset:custom.materialPreset,values:{...materialPresetValues(custom.materialPreset),tier},surfaces}
  }
  // An explicit, Lab-only surface study exercises the ordinary resolver;
  // default Dense content and Classic material remain unchanged.
  if(contentOpticalStudy&&tier==='full'&&chosen.material.preset!=='matte'){
    surfaces.content={...surfaces.content,tier:'full',blur:8}
  }
  return {...chosen.material,values:{...chosen.material.values,tier},surfaces}
}

export function resolveLabAppearance(root: HTMLElement, choice: string, tier: MaterialTier, reduceTransparency: boolean, custom:LabCustomAppearance = labCustomDefaults,contentOpticalStudy=false, benchmarkAccent?: string) {
  const chosen = labAppearanceChoices.find(value => value.id === choice)?.settings ?? fallback
  const setting=benchmarkAccent?{...chosen,accent:'custom' as const,customAccent:benchmarkAccent,appearance:{...chosen.appearance,roleOverrides:{...chosen.appearance.roleOverrides,primaryActions:1,focus:1}}}:choice==='custom-roles'?{...chosen,accent:'custom' as const,customAccent:custom.accent,appearance:{...chosen.appearance,roleOverrides:custom.roleOverrides}}:chosen
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  applyThemeTokensToElement(root, setting.theme, setting.accent, setting.customAccent, setting.appearance, setting.themeMode, dark ? 'dark' : 'light')
  const environment = readMaterialEnvironment(reduceTransparency)
  const material = resolveMaterial(labMaterialForChoice(chosen,choice,tier,custom,contentOpticalStudy), environment)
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
  publishMaterialRoleDatasets(root, material)
  root.dataset.prismAppearanceChoice = choice
  root.dataset.materialCapability = !environment.backdropFilterSupported ? 'unsupported' : material.effective.tier === 'solid' ? 'solid' : 'backdrop'
  root.dataset.materialAccessibilityFallback = environment.reducedTransparency || environment.forcedColors || environment.increasedContrast ? 'active' : 'inactive'
  root.dataset.motion = motion.reduced ? 'reduce' : motion.intensity
  root.dataset.geometryPreset = geometry.config.preset
  root.dataset.typographyDensity = text.config.density
  for (const tokens of [material.tokens, geometry.tokens, text.tokens, motion.tokens]) {
    for (const [key, value] of Object.entries(tokens)) {
      // Do not republish the whole material map on an accent-only change.
      // Re-read the inline declaration so external changes still get repaired.
      if (root.style.getPropertyValue(key) !== value || root.style.getPropertyPriority(key)) {
        root.style.setProperty(key, value)
      }
    }
  }
}
