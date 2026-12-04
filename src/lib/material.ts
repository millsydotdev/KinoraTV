
export const MATERIAL_PRESETS = {
  spatial: { label: 'Spatial Glass', opacity: 0.84, blur: 18, saturation: 1.08, tint: 0.18, edge: 0.38, highlight: 0.22, reflection: 0.12, shadow: 0.48, elevation: 0.55, depth: 0.5, ambient: 0.16 },
  liquid: { label: 'Liquid Glass', opacity: 0.70, blur: 22, saturation: 1.18, tint: 0.12, edge: 0.34, highlight: 0.34, reflection: 0.28, shadow: 0.4, elevation: 0.5, depth: 0.68, ambient: 0.24 },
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
  guideInfo: ['Floating', 'TV Guide information'], channelDrawer: ['Modal', 'Channel drawer'], videoDock: ['Cinema', 'Video transport dock'], playbackControls: ['Interactive', 'Playback controls'],
  broadcastHub: ['Optical', 'Broadcast Hub'], miniGuide: ['Dense', 'Mini Guide'], playerHub: ['Floating', 'Player Control Hub'], playerInfo: ['Dense', 'Player information'],
  recovery: ['Floating', 'Recovery interface'], audioBar: ['Audio', 'Persistent audio player'], audioExpanded: ['Audio', 'Expanded audio player'], menu: ['Floating', 'Menu'],
  submenu: ['Floating', 'Submenu'], contextMenu: ['Floating', 'Context menu'], popover: ['Floating', 'Popover'], dialog: ['Modal', 'Dialog'], drawer: ['Modal', 'Drawer'],
  bottomSheet: ['Modal', 'Bottom sheet'], notification: ['Floating', 'Notification'], task: ['Floating', 'Background task'], settings: ['Dense', 'Settings surface'],
  microphone: ['Voice and assistant', 'Microphone HUD'], command: ['Floating', 'Command interface'], device: ['Floating', 'Device interface'], assistant: ['Voice and assistant', 'Assistant workspace'], controlCentre: ['Structural', 'Control Centre'],
} as const satisfies Record<string, readonly [string, string]>
export type MaterialSurface = keyof typeof MATERIAL_SURFACES
export const MATERIAL_ACTIVE_SURFACES: readonly MaterialSurface[] = [
  'sidebar', 'sidebarSelection', 'header', 'search', 'videoDock', 'playbackControls', 'broadcastHub', 'playerHub', 'playerInfo', 'recovery', 'audioBar', 'menu', 'contextMenu', 'dialog', 'drawer', 'settings',
]

export interface MaterialValues extends Record<MaterialProperty, number> { tier: MaterialTier }
export type MaterialSurfaceOverrides = Partial<MaterialValues>
export interface MaterialConfig { preset: MaterialPreset; values: MaterialValues; surfaces: Partial<Record<MaterialSurface, MaterialSurfaceOverrides>> }

export function materialPresetValues(preset: MaterialPreset) {
  const { label: _label, ...values } = MATERIAL_PRESETS[preset]
  return values
}

export const defaultMaterial: MaterialConfig = {
  preset: 'spatial',
  values: { ...materialPresetValues('spatial'), tier: 'balanced' },
  surfaces: {},
}

const ranges: Record<MaterialProperty, readonly [number, number]> = {
  opacity: [0.35, 1], blur: [0, 32], saturation: [0.75, 1.3], tint: [0, 0.5], edge: [0, 1], highlight: [0, 1], reflection: [0, 1], shadow: [0, 1], elevation: [0, 1], depth: [0, 1], ambient: [0, 1],
}
const properties = Object.keys(ranges) as MaterialProperty[]
const tiers: MaterialTier[] = ['full', 'balanced', 'lightweight', 'solid']
const presets = Object.keys(MATERIAL_PRESETS) as MaterialPreset[]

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
      if (!(id in MATERIAL_SURFACES) || !override || typeof override !== 'object' || Array.isArray(override)) continue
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
const roleTuning: Record<string, readonly [number, number]> = {
  Structural: [0.04, 0.85], Floating: [-0.04, 0.85], Interactive: [0.04, 0.55], Optical: [-0.08, 1.1],
  Dense: [0.14, 0], Modal: [0.08, 0.75], Cinema: [0.05, 0.8], Audio: [0.03, 0.7], 'Voice and assistant': [0, 0.75],
}

/** Only material composition is returned here; semantic colors stay with theme.ts. */
export function resolveMaterial(config: unknown): { requested: MaterialValues; effective: MaterialValues; surfaceValues: MaterialConfig['surfaces']; tokens: Record<string, string> } {
  const clean = sanitizeMaterial(config)
  const requested = clean.values
  const effective = { ...requested }
  if (requested.tier === 'lightweight' || requested.tier === 'solid' || clean.preset === 'performance' || clean.preset === 'oled') effective.blur = 0
  if (requested.tier === 'solid' || clean.preset === 'matte' || clean.preset === 'highContrast') effective.opacity = 1
  else effective.opacity = Math.max(0.68, effective.opacity)
  const tokens: Record<string, string> = {
    '--material-opacity-global': `${cssNumber(requested.opacity * 100)}%`, '--material-blur-global': `${cssNumber(requested.blur)}px`,
    '--material-opacity-effective-global': `${cssNumber(effective.opacity * 100)}%`, '--material-blur-effective-global': `${cssNumber(effective.blur)}px`,
    '--material-saturation-global': String(cssNumber(requested.saturation)), '--material-tint-strength': `${cssNumber(requested.tint * 100)}%`,
    '--material-edge-strength': String(cssNumber(requested.edge)), '--material-highlight-strength': String(cssNumber(requested.highlight)),
    '--material-reflection-strength': String(cssNumber(requested.reflection)), '--material-shadow-strength': `${cssNumber(requested.shadow * 100)}%`,
    '--material-elevation-strength': String(cssNumber(requested.elevation)), '--material-depth-strength': String(cssNumber(requested.depth)),
    '--material-ambient-strength': String(cssNumber(requested.ambient)), '--material-tier': requested.tier,
  }
  for (const id of Object.keys(MATERIAL_SURFACES) as MaterialSurface[]) {
    const [opacityOffset, blurScale] = roleTuning[MATERIAL_SURFACES[id][0]] ?? [0, 1]
    const roleDefaults = { ...requested, opacity: Math.min(1, requested.opacity + opacityOffset), blur: requested.blur * blurScale }
    const merged = { ...roleDefaults, ...clean.surfaces[id] }
    const fullTier = merged.tier === 'full' || merged.tier === 'balanced'
    const blur = !fullTier || merged.tier === 'lightweight' ? 0 : merged.blur
    tokens[`--material-${id}-opacity`] = `${cssNumber(merged.opacity * 100)}%`
    tokens[`--material-${id}-blur`] = `${cssNumber(blur)}px`
    for (const key of properties) {
      const value = merged[key]
      tokens[`--material-${id}-${key}-value`] = String(cssNumber(value))
      if (key === 'opacity' || key === 'blur') continue
      tokens[`--material-${id}-${key}`] = key === 'tint' || key === 'shadow'
        ? `${cssNumber(value * 100)}%`
        : String(cssNumber(value))
    }
  }
  return { requested, effective, surfaceValues: clean.surfaces, tokens }
}
