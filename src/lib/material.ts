
export const MATERIAL_PRESETS = {
  spatial: { label: 'Spatial Glass', opacity: 0.70, blur: 20, saturation: 1.28, tint: 0.12, edge: 0.48, highlight: 0.42, reflection: 0.16, shadow: 0.54, elevation: 0.62, depth: 0.58, ambient: 0.22 },
  liquid: { label: 'Liquid Glass', opacity: 0.68, blur: 24, saturation: 1.30, tint: 0.14, edge: 0.42, highlight: 0.46, reflection: 0.28, shadow: 0.46, elevation: 0.56, depth: 0.68, ambient: 0.26 },
  frosted: { label: 'Frosted Glass', opacity: 0.90, blur: 26, saturation: 1.04, tint: 0.24, edge: 0.32, highlight: 0.16, reflection: 0.08, shadow: 0.52, elevation: 0.55, depth: 0.42, ambient: 0.10 },
  crystal: { label: 'Crystal Glass', opacity: 0.66, blur: 12, saturation: 1.12, tint: 0.08, edge: 0.58, highlight: 0.4, reflection: 0.34, shadow: 0.5, elevation: 0.64, depth: 0.72, ambient: 0.2 },
  smoked: { label: 'Smoked Glass', opacity: 0.92, blur: 15, saturation: 0.88, tint: 0.36, edge: 0.28, highlight: 0.12, reflection: 0.04, shadow: 0.62, elevation: 0.6, depth: 0.6, ambient: 0.08 },
  satin: { label: 'Satin Glass', opacity: 0.88, blur: 10, saturation: 1.02, tint: 0.18, edge: 0.3, highlight: 0.14, reflection: 0.1, shadow: 0.4, elevation: 0.42, depth: 0.32, ambient: 0.12 },
  matte: { label: 'Matte', opacity: 1, blur: 0, saturation: 1, tint: 0.08, edge: 0.24, highlight: 0.04, reflection: 0, shadow: 0.3, elevation: 0.32, depth: 0.18, ambient: 0.04 },
  minimal: { label: 'Minimal', opacity: 0.96, blur: 4, saturation: 1, tint: 0.05, edge: 0.18, highlight: 0.06, reflection: 0.02, shadow: 0.22, elevation: 0.22, depth: 0.12, ambient: 0.02 },
  oled: { label: 'OLED-oriented material', opacity: 0.98, blur: 0, saturation: 1, tint: 0.04, edge: 0.2, highlight: 0.06, reflection: 0, shadow: 0.18, elevation: 0.18, depth: 0.1, ambient: 0 },
  highContrast: { label: 'High Contrast', opacity: 1, blur: 0, saturation: 1, tint: 0, edge: 0.72, highlight: 0.08, reflection: 0, shadow: 0.7, elevation: 0.48, depth: 0.2, ambient: 0 },
  performance: { label: 'Performance', opacity: 0.96, blur: 0, saturation: 1, tint: 0.06, edge: 0.2, highlight: 0.05, reflection: 0, shadow: 0.2, elevation: 0.2, depth: 0.08, ambient: 0 },
} as const

export type MaterialPreset = keyof typeof MATERIAL_PRESETS
export type MaterialProperty = 'opacity' | 'blur' | 'saturation' | 'tint' | 'edge' | 'highlight' | 'reflection' | 'shadow' | 'elevation' | 'depth' | 'ambient'
export type MaterialTier = 'full' | 'balanced' | 'lightweight' | 'solid'
export const MATERIAL_SURFACES = {
  sidebar: ['Structural', 'Sidebar'], sidebarSelection: ['Interactive', 'Sidebar selection'], header: ['Structural', 'Header'], search: ['Interactive', 'Global search'],
  content: ['Dense', 'Content panel'], mediaCard: ['Dense', 'Media card'], homeControls: ['Floating', 'Home controls'], guideToolbar: ['Structural', 'TV Guide toolbar'],
  guideInfo: ['Dense', 'TV Guide information'], channelDrawer: ['Modal', 'Channel drawer'], videoDock: ['Cinema', 'Video transport dock'], playbackControls: ['Interactive', 'Playback controls'],
  broadcastHub: ['Optical', 'Broadcast Hub'], miniGuide: ['Dense', 'Mini Guide'], playerHub: ['Floating', 'Player Control Hub'], playerInfo: ['Dense', 'Player information'],
  recovery: ['Floating', 'Recovery interface'], audioBar: ['Audio', 'Persistent audio player'], audioExpanded: ['Audio', 'Expanded audio player'], menu: ['Floating', 'Menu'],
  submenu: ['Floating', 'Submenu'], contextMenu: ['Floating', 'Context menu'], popover: ['Floating', 'Popover'], tourGuidance: ['Floating', 'Guided tour'], dialog: ['Modal', 'Dialog'], drawer: ['Modal', 'Drawer'],
  bottomSheet: ['Modal', 'Bottom sheet'], notification: ['Floating', 'Notification'], task: ['Floating', 'Background task'], settings: ['Dense', 'Settings surface'],
  microphone: ['Voice and assistant', 'Microphone HUD'], command: ['Floating', 'Command interface'], device: ['Floating', 'Device interface'], assistant: ['Voice and assistant', 'Assistant workspace'], controlCentre: ['Structural', 'Control Centre'],
} as const satisfies Record<string, readonly [string, string]>
export type MaterialSurface = keyof typeof MATERIAL_SURFACES
export const MATERIAL_ACTIVE_SURFACES: readonly MaterialSurface[] = [
  'sidebar', 'sidebarSelection', 'header', 'search', 'content', 'homeControls', 'mediaCard', 'guideToolbar', 'guideInfo', 'channelDrawer', 'videoDock', 'playbackControls', 'broadcastHub', 'miniGuide', 'playerHub', 'playerInfo', 'recovery', 'audioBar', 'audioExpanded', 'menu', 'submenu', 'contextMenu', 'popover', 'tourGuidance', 'dialog', 'drawer', 'notification', 'task', 'settings', 'microphone', 'device', 'command',
]

export interface MaterialValues extends Record<MaterialProperty, number> { tier: MaterialTier }
export type MaterialSurfaceOverrides = Partial<MaterialValues>
export interface MaterialConfig { preset: MaterialPreset; values: MaterialValues; surfaces: Partial<Record<MaterialSurface, MaterialSurfaceOverrides>> }

export interface MaterialEnvironment {
  reducedTransparency: boolean
  forcedColors: boolean
  increasedContrast: boolean
  backdropFilterSupported: boolean
}

export interface ResolvedSurfaceMaterial {
  role: string
  requestedGlobal: MaterialValues
  requestedRole: MaterialValues
  requestedOverride: MaterialSurfaceOverrides
  requested: MaterialValues
  effective: MaterialValues
  inheritance: Partial<Record<MaterialProperty, 'surface' | 'role' | 'global'>>
  constraints: string[]
  renderingCapabilities: { backdropFilter: boolean; backdropSampling: boolean }
  unsupportedProperties: MaterialProperty[]
}

export const defaultMaterialEnvironment: MaterialEnvironment = {
  reducedTransparency: false,
  forcedColors: false,
  increasedContrast: false,
  backdropFilterSupported: true,
}

export function materialPresetValues(preset: MaterialPreset) {
  const { label: _label, ...values } = MATERIAL_PRESETS[preset]
  return values
}

export const defaultMaterial: MaterialConfig = {
  preset: 'spatial',
  values: { ...materialPresetValues('spatial'), tier: 'balanced' },
  surfaces: {},
}
export const classicMaterial: MaterialConfig = {
  preset: 'matte', values: { ...materialPresetValues('matte'), tint: 0, ambient: 0, tier: 'solid' }, surfaces: {},
}

export const defaultSpatialMaterial: MaterialConfig = {
  preset: 'spatial',
  values: { ...materialPresetValues('spatial'), tier: 'full' },
  surfaces: {},
}

/**
 * Spatial Glass preset baseline per surface, applied as relative offsets from global
 * preset values so global opacity/blur/optical controls always cascade to every surface
 * unless the user creates an explicit per-surface override.
 */
const SPATIAL_SURFACE_BASELINES: Partial<Record<MaterialSurface, MaterialSurfaceOverrides>> = {
  sidebar: { opacity: 0.47, blur: 20, saturation: 1.30, edge: 0.42, highlight: 0.58, reflection: 0.14, shadow: 0.56 },
  header: { opacity: 0.47, blur: 18, saturation: 1.28, edge: 0.38, highlight: 0.54, reflection: 0.12 },
  search: { opacity: 0.52, blur: 18, saturation: 1.28, edge: 0.42, highlight: 0.52, reflection: 0.12 },
  homeControls: { opacity: 0.54, blur: 18, saturation: 1.28, edge: 0.46, highlight: 0.58, reflection: 0.14 },
  menu: { opacity: 0.68, blur: 22, saturation: 1.30, edge: 0.46, highlight: 0.62, reflection: 0.16 },
  contextMenu: { opacity: 0.68, blur: 22, saturation: 1.30, edge: 0.48, highlight: 0.64, reflection: 0.18 },
  popover: { opacity: 0.68, blur: 20, saturation: 1.30, edge: 0.46, highlight: 0.58, reflection: 0.14 },
  tourGuidance: { opacity: 0.76, blur: 22, saturation: 1.26, tint: 0.16, edge: 0.52, highlight: 0.62, reflection: 0.16, shadow: 0.72, elevation: 0.76, depth: 0.72, ambient: 0.24 },
  settings: { opacity: 0.87, blur: 12, edge: 0.28, highlight: 0.32, reflection: 0.06 },
  content: { opacity: 0.94, edge: 0.22, highlight: 0.24 },
  dialog: { opacity: 0.88, blur: 22, saturation: 1.24, edge: 0.44, highlight: 0.52, reflection: 0.12 },
  notification: { opacity: 0.72, blur: 22, saturation: 1.30, edge: 0.46, highlight: 0.60, reflection: 0.16 },
}

const ranges: Record<MaterialProperty, readonly [number, number]> = {
  opacity: [0.35, 1], blur: [0, 32], saturation: [0.75, 1.3], tint: [0, 0.5], edge: [0, 1], highlight: [0, 1], reflection: [0, 1], shadow: [0, 1], elevation: [0, 1], depth: [0, 1], ambient: [0, 1],
}
const properties = Object.keys(ranges) as MaterialProperty[]
const tiers: MaterialTier[] = ['full', 'balanced', 'lightweight', 'solid']
const presets = Object.keys(MATERIAL_PRESETS) as MaterialPreset[]
const tierRank: Record<MaterialTier, number> = { full: 0, balanced: 1, lightweight: 2, solid: 3 }
const opacityFloor: Record<MaterialSurface, number> = {
  sidebar: 0.42, sidebarSelection: 0.56, header: 0.42, search: 0.48,
  content: 0.84, mediaCard: 0.46, homeControls: 0.46, guideToolbar: 0.52,
  guideInfo: 0.76, channelDrawer: 0.62, videoDock: 0.52, playbackControls: 0.56,
  broadcastHub: 0.42, miniGuide: 0.84, playerHub: 0.56, playerInfo: 0.8,
  recovery: 0.58, audioBar: 0.56, audioExpanded: 0.6, menu: 0.46,
  submenu: 0.88, contextMenu: 0.88, popover: 0.5, tourGuidance: 0.68, dialog: 0.62,
  drawer: 0.62, bottomSheet: 0.62, notification: 0.62, task: 1,
  settings: 0.86, microphone: 0.58, command: 0.64, device: 0.62,
  assistant: 0.6, controlCentre: 0.7,
}
const roleOpacityOffset: Record<string, number> = {
  Structural: 0.02, Floating: -0.04, Interactive: 0.04, Optical: -0.06,
  Dense: 0.12, Modal: 0.06, Cinema: 0.02, Audio: 0.02, 'Voice and assistant': 0,
}
const roleBlurScale: Record<string, number> = {
  Structural: 0.75, Floating: 0.72, Interactive: 0.45, Optical: 1,
  Dense: 0, Modal: 0.68, Cinema: 0.65, Audio: 0.62, 'Voice and assistant': 0.65,
}
const roleOpticalScales: Record<string, Partial<Record<MaterialProperty, number>>> = {
  Structural: { shadow: 0.84, elevation: 0.86, depth: 0.9, highlight: 0.88, reflection: 0.78 },
  Interactive: { edge: 1.12, highlight: 1.18 },
  Dense: { shadow: 0.72, elevation: 0.76, depth: 0.84, highlight: 0.74, reflection: 0.66 },
  Floating: { shadow: 1.22, elevation: 1.2, depth: 1.12, highlight: 1.08, reflection: 1.06 },
  Modal: { shadow: 1.24, elevation: 1.16, depth: 1.12 },
}

export function sanitizeMaterial(value: unknown): MaterialConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultMaterial
  const raw = value as Partial<MaterialConfig>
  const preset = presets.includes(raw.preset as MaterialPreset) ? raw.preset as MaterialPreset : defaultMaterial.preset
  const base = materialPresetValues(preset)
  const cleanValues = (candidate: unknown, fallback: MaterialValues): MaterialValues => {
    const input = candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate as Partial<MaterialValues> : {}
    const values = {} as MaterialValues
    for (const key of properties) {
      const [min, max] = ranges[key]
      const n = input[key]
      values[key] = typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback[key]
    }
    values.tier = tiers.includes(input.tier as MaterialTier) ? input.tier as MaterialTier : fallback.tier
    return values
  }
  const values = cleanValues(raw.values, { ...base, tier: defaultMaterial.values.tier })
  const surfaces: MaterialConfig['surfaces'] = {}
  if (raw.surfaces && typeof raw.surfaces === 'object' && !Array.isArray(raw.surfaces)) {
    for (const [id, override] of Object.entries(raw.surfaces)) {
      if (!Object.hasOwn(MATERIAL_SURFACES, id) || !override || typeof override !== 'object' || Array.isArray(override)) continue
      const clean: MaterialSurfaceOverrides = {}
      for (const key of properties) {
        const n = (override as MaterialSurfaceOverrides)[key]
        if (typeof n === 'number' && Number.isFinite(n)) {
          const [min, max] = ranges[key]
          clean[key] = Math.min(max, Math.max(min, n))
        }
      }
      if ((override as MaterialSurfaceOverrides).tier && tiers.includes((override as MaterialSurfaceOverrides).tier!)) clean.tier = (override as MaterialSurfaceOverrides).tier
      if (Object.keys(clean).length) surfaces[id as MaterialSurface] = clean
    }
  }
  return { preset, values, surfaces }
}

const cssNumber = (n: number) => Number(n.toFixed(3))
function valueToken(property: MaterialProperty, value: number): string {
  if (property === 'opacity') return `${cssNumber(value * 100)}%`
  if (property === 'blur') return `${cssNumber(value)}px`
  if (property === 'tint' || property === 'shadow' || property === 'reflection') return `${cssNumber(value * 100)}%`
  return String(cssNumber(value))
}

export function readMaterialEnvironment(reduceTransparencyPreference = false): MaterialEnvironment {
  const media = typeof window === 'undefined' ? undefined : window.matchMedia
  const matches = (query: string) => media?.call(window, query).matches ?? false
  const css = typeof CSS === 'undefined' ? undefined : CSS
  const backdropFilterSupported = !!css && (css.supports('backdrop-filter', 'blur(1px)') || css.supports('-webkit-backdrop-filter', 'blur(1px)'))
  return {
    reducedTransparency: reduceTransparencyPreference || matches('(prefers-reduced-transparency: reduce)'),
    forcedColors: matches('(forced-colors: active)'),
    increasedContrast: matches('(prefers-contrast: more)'),
    backdropFilterSupported,
  }
}

/** Theme colors stay in theme.ts; this resolver owns requested and effective material values. */
export function resolveMaterial(config: unknown, environment: MaterialEnvironment = defaultMaterialEnvironment): {
  requested: MaterialValues
  effective: MaterialValues
  surfaceValues: MaterialConfig['surfaces']
  surfaces: Record<MaterialSurface, ResolvedSurfaceMaterial>
  constraints: string[]
  customised: boolean
  tokens: Record<string, string>
} {
  const clean = sanitizeMaterial(config)
  const requested = clean.values
  const effective = { ...requested }
  const globalConstraints: string[] = []
  let minimumTier: MaterialTier = requested.tier
  const constrainTier = (tier: MaterialTier) => {
    if (tierRank[tier] > tierRank[minimumTier]) minimumTier = tier
  }
  if (clean.preset === 'matte' || clean.preset === 'highContrast') {
    constrainTier('solid')
    globalConstraints.push(`${MATERIAL_PRESETS[clean.preset].label} preset requires solid material.`)
  } else if (clean.preset === 'performance' || clean.preset === 'oled') {
    constrainTier('lightweight')
    globalConstraints.push(`${MATERIAL_PRESETS[clean.preset].label} preset disables backdrop sampling.`)
  }
  if (environment.reducedTransparency) { constrainTier('solid'); globalConstraints.push('Reduced transparency requires opaque material without backdrop sampling.') }
  if (environment.forcedColors) { constrainTier('solid'); globalConstraints.push('Forced colors require system surfaces without backdrop sampling.') }
  if (environment.increasedContrast || clean.preset === 'highContrast') {
    constrainTier('solid')
    globalConstraints.push('High contrast requires opaque surfaces and no backdrop sampling.')
  }
  if (!environment.backdropFilterSupported) {
    constrainTier('solid')
    globalConstraints.push('This rendering environment does not support backdrop filters.')
  }
  effective.tier = minimumTier
  if (tierRank[minimumTier] >= tierRank.lightweight) effective.blur = 0
  else if (minimumTier === 'balanced') {
    effective.blur = Math.min(12, requested.blur)
    if (requested.blur > 12) globalConstraints.push('Balanced tier caps blur at 12px.')
  }
  if (tierRank[minimumTier] === tierRank.solid) effective.opacity = 1
  else effective.opacity = requested.opacity
  const tokens: Record<string, string> = {
    '--material-opacity-global': `${cssNumber(requested.opacity * 100)}%`, '--material-blur-global': `${cssNumber(requested.blur)}px`,
    '--material-opacity-effective-global': `${cssNumber(effective.opacity * 100)}%`, '--material-blur-effective-global': `${cssNumber(effective.blur)}px`,
    '--material-saturation-global': String(cssNumber(requested.saturation)), '--material-tint-strength': `${cssNumber(requested.tint * 100)}%`,
    '--material-reflection-effective-global': `${cssNumber(requested.reflection * 100)}%`,
    '--material-edge-strength': String(cssNumber(requested.edge)), '--material-highlight-strength': String(cssNumber(requested.highlight)),
    '--material-reflection-strength': String(cssNumber(requested.reflection)), '--material-shadow-strength': `${cssNumber(requested.shadow * 100)}%`,
    '--material-elevation-strength': String(cssNumber(requested.elevation)), '--material-depth-strength': String(cssNumber(requested.depth)),
    '--material-ambient-strength': String(cssNumber(requested.ambient)), '--material-tier': requested.tier,
    '--material-tier-effective-global': effective.tier,
    '--material-filter-effective-global': environment.backdropFilterSupported && tierRank[minimumTier] < tierRank.lightweight && effective.blur > 0
      ? `saturate(${cssNumber(requested.saturation)}) blur(${cssNumber(effective.blur)}px)` : 'none',
  }
  const surfaces = {} as Record<MaterialSurface, ResolvedSurfaceMaterial>
  const spatialPresetBase = MATERIAL_PRESETS.spatial
  for (const id of Object.keys(MATERIAL_SURFACES) as MaterialSurface[]) {
    const [role, label] = MATERIAL_SURFACES[id]
    const spatialBaseline = clean.preset === 'spatial' ? SPATIAL_SURFACE_BASELINES[id] : undefined
    const roleDefaults = {
      ...requested,
      opacity: Math.min(1, Math.max(ranges.opacity[0], spatialBaseline?.opacity !== undefined
        ? requested.opacity + (spatialBaseline.opacity - spatialPresetBase.opacity)
        : requested.opacity + (roleOpacityOffset[role] ?? 0))),
      blur: Math.min(ranges.blur[1], Math.max(0, spatialBaseline?.blur !== undefined
        ? (spatialPresetBase.blur > 0 ? requested.blur * (spatialBaseline.blur / spatialPresetBase.blur) : requested.blur)
        : requested.blur * (roleBlurScale[role] ?? 1))),
    }
    for (const key of properties) {
      if (key === 'opacity' || key === 'blur') continue
      const [min, max] = ranges[key]
      if (spatialBaseline?.[key] !== undefined) {
        roleDefaults[key] = Math.min(max, Math.max(min, requested[key] + (spatialBaseline[key]! - spatialPresetBase[key])))
      } else {
        const scale = roleOpticalScales[role]?.[key] ?? 1
        roleDefaults[key] = Math.min(max, Math.max(min, requested[key] * scale))
      }
    }
    const override = clean.surfaces[id] ?? {}
    const requestedSurface = { ...roleDefaults, ...override }
    const localTier = override.tier ?? requested.tier
    // Task receipts contain dense status/operation text above live page content.
    // The header may create a backdrop sampling boundary, so blur cannot be
    // relied on to hide labels underneath. Resolve only this role as solid;
    // preserve the requested Look and optical colour/edge/elevation inputs.
    const surfaceTier = id === 'task' ? 'solid' : tierRank[localTier] > tierRank[minimumTier] ? localTier : minimumTier
    const surfaceConstraints = [...globalConstraints]
    if (id === 'task') surfaceConstraints.push('Background task requires opaque material without backdrop sampling for receipt legibility.')
    let resolvedOpacity = requestedSurface.opacity
    let resolvedBlur = requestedSurface.blur
    if (resolvedOpacity < opacityFloor[id]) {
      resolvedOpacity = opacityFloor[id]
      surfaceConstraints.push(`${label} opacity is limited to ${Math.round(opacityFloor[id] * 100)}% for foreground legibility.`)
    }
    if (tierRank[surfaceTier] >= tierRank.lightweight) {
      resolvedBlur = 0
      if (requestedSurface.blur > 0) surfaceConstraints.push(`${surfaceTier} tier disables backdrop sampling.`)
    } else {
      // True dialogs already separate their content with a modal scrim and
      // stronger fill. Keep their backdrop budget lower than floating chrome.
      const blurLimit = surfaceTier === 'balanced' ? (id === 'dialog' ? 8 : 12) : 32
      resolvedBlur = Math.min(blurLimit, resolvedBlur)
      if (requestedSurface.blur > blurLimit) surfaceConstraints.push(`${surfaceTier} tier caps blur at ${blurLimit}px.`)
    }
    if (tierRank[surfaceTier] === tierRank.solid) resolvedOpacity = 1
    const surfaceEffective = { ...requestedSurface, opacity: resolvedOpacity, blur: resolvedBlur, tier: surfaceTier }
    const inheritance: ResolvedSurfaceMaterial['inheritance'] = {}
    for (const key of properties) {
      const value = requestedSurface[key]
      // Inheritance is the source rule, not equality at a particular input.
      // Clamping (e.g. opacity 100%, blur 0) can make a role-derived number
      // temporarily equal its global parent without removing that role rule.
      const roleDerived = spatialBaseline?.[key] !== undefined
        ? spatialBaseline[key] !== spatialPresetBase[key]
        : key === 'opacity' ? (roleOpacityOffset[role] ?? 0) !== 0
          : key === 'blur' ? (roleBlurScale[role] ?? 1) !== 1
            : (roleOpticalScales[role]?.[key] ?? 1) !== 1
      inheritance[key] = override[key] !== undefined ? 'surface' : roleDerived ? 'role' : 'global'
      tokens[`--material-${id}-${key}-value`] = String(cssNumber(value))
      tokens[`--material-${id}-${key}`] = valueToken(key, value)
      tokens[`--material-${id}-${key}-effective`] = valueToken(key, surfaceEffective[key])
    }
    tokens[`--material-${id}-tier-effective`] = surfaceTier
    const backdropSampling = environment.backdropFilterSupported && tierRank[surfaceTier] < tierRank.lightweight && resolvedBlur > 0
    tokens[`--material-${id}-filter-effective`] = backdropSampling
      ? `saturate(${cssNumber(surfaceEffective.saturation)}) blur(${cssNumber(surfaceEffective.blur)}px)` : 'none'
    surfaces[id] = {
      role, requestedGlobal: requested, requestedRole: roleDefaults, requestedOverride: override,
      requested: requestedSurface, effective: surfaceEffective, inheritance,
      constraints: [...new Set(surfaceConstraints)],
      renderingCapabilities: { backdropFilter: environment.backdropFilterSupported, backdropSampling },
      unsupportedProperties: backdropSampling ? [] : ['blur', 'saturation'],
    }
  }
  const baseValues = materialPresetValues(clean.preset)
  const customised = properties.some((key) => clean.values[key] !== baseValues[key]) || clean.values.tier !== defaultMaterial.values.tier || Object.keys(clean.surfaces).length > 0
  return { requested, effective, surfaceValues: clean.surfaces, surfaces, constraints: globalConstraints, customised, tokens }
}
