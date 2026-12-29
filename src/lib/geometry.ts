export const GEOMETRY_PRESETS = {
  refined: { structural: 20, floating: 16, control: 8, artwork: 10, navigation: 12, player: 18 },
  soft: { structural: 24, floating: 20, control: 10, artwork: 12, navigation: 15, player: 21 },
  rounded: { structural: 28, floating: 24, control: 14, artwork: 16, navigation: 18, player: 25 },
  compact: { structural: 14, floating: 12, control: 6, artwork: 8, navigation: 9, player: 14 },
  custom: { structural: 20, floating: 16, control: 8, artwork: 10, navigation: 12, player: 18 },
} as const

export type GeometryPreset = keyof typeof GEOMETRY_PRESETS
export type GeometryRole = keyof (typeof GEOMETRY_PRESETS)['refined']
export type GeometryOverrides = Partial<Record<GeometryRole, number>>

export interface GeometryConfig {
  version: 1
  preset: GeometryPreset
  intensity: number
  overrides: GeometryOverrides
}

export const defaultGeometry: GeometryConfig = {
  version: 1,
  preset: 'refined',
  intensity: 100,
  overrides: {},
}

export const GEOMETRY_ROLE_MAX: Record<GeometryRole, number> = {
  structural: 32,
  floating: 28,
  control: 24,
  artwork: 28,
  navigation: 28,
  player: 32,
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

export function sanitizeGeometry(value: unknown): GeometryConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultGeometry
  const input = value as Partial<GeometryConfig>
  const preset = Object.hasOwn(GEOMETRY_PRESETS, input.preset ?? '') ? input.preset as GeometryPreset : defaultGeometry.preset
  const rawOverrides = input.overrides && typeof input.overrides === 'object' && !Array.isArray(input.overrides) ? input.overrides : {}
  const overrides = Object.fromEntries((Object.keys(GEOMETRY_ROLE_MAX) as GeometryRole[]).flatMap((role) => {
    const override = (rawOverrides as Record<string, unknown>)[role]
    return typeof override === 'number' && Number.isFinite(override)
      ? [[role, bounded(override, GEOMETRY_PRESETS[preset][role], 0, GEOMETRY_ROLE_MAX[role])]]
      : []
  })) as GeometryOverrides
  return {
    version: 1,
    preset,
    intensity: bounded(input.intensity, defaultGeometry.intensity, 0, 100),
    overrides,
  }
}

// Entering Custom keeps the displayed radii so the user can edit one role at a time.
export function selectGeometryPreset(config: GeometryConfig, preset: GeometryPreset): GeometryConfig {
  if (preset === config.preset) return config
  if (preset !== 'custom') return { ...config, preset, overrides: {} }
  const current = resolveGeometry(config)
  // Preserve actual edits, even when equal to the parent. Only pin inherited
  // radii that would visibly change when switching to the Custom baseline.
  const overrides = { ...current.config.overrides }
  for (const role of Object.keys(current.values) as GeometryRole[]) {
    if (overrides[role] === undefined && current.values[role] !== GEOMETRY_PRESETS.custom[role]) {
      overrides[role] = current.values[role]
    }
  }
  return { ...current.config, preset, overrides }
}

export function resetGeometryRole(config: GeometryConfig, role: GeometryRole): GeometryConfig {
  const overrides = { ...config.overrides }
  delete overrides[role]
  return { ...config, overrides }
}

export function resolveGeometry(value: GeometryConfig) {
  const config = sanitizeGeometry(value)
  const base = GEOMETRY_PRESETS.refined
  const preset = GEOMETRY_PRESETS[config.preset]
  const roles = Object.keys(base) as GeometryRole[]
  const values = Object.fromEntries(roles.map((role) => {
    const blended = base[role] + (preset[role] - base[role]) * (config.intensity / 100)
    return [role, Math.round(config.overrides[role] ?? blended)]
  })) as Record<GeometryRole, number>
  const radius = (role: GeometryRole) => `${values[role]}px`
  const derived = {
    shell: radius('structural'),
    navigation: radius('navigation'),
    navigationItem: `${Math.max(0, values.navigation - 2)}px`,
    nestedNavigation: `${Math.max(0, values.navigation - 5)}px`,
    header: radius('floating'),
    floatingPanel: radius('floating'),
    menu: radius('floating'),
    menuItem: `${Math.min(values.control, Math.max(0, values.floating - 6))}px`,
    submenu: radius('floating'),
    popover: radius('floating'),
    tooltip: `${Math.min(values.control, 6)}px`,
    dialog: radius('structural'),
    drawer: radius('structural'),
    bottomSheet: radius('structural'),
    mediaCard: radius('artwork'),
    artwork: radius('artwork'),
    thumbnail: `${Math.max(0, values.artwork - 2)}px`,
    input: radius('control'),
    button: radius('control'),
    iconButton: radius('control'),
    segmented: radius('control'),
    selection: `${Math.max(2, values.control - 2)}px`,
    sliderTrack: '999px',
    sliderThumb: '999px',
    progress: '999px',
    playerDock: radius('player'),
    playbackControl: radius('control'),
    broadcastHub: radius('player'),
    precisionBadge: '4px',
  }
  const tokens = Object.fromEntries(Object.entries(derived).map(([name, value]) => [
    `--geometry-radius-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    value,
  ]))
  Object.assign(tokens, {
    '--geometry-radius-structural': radius('structural'),
    '--geometry-radius-floating': radius('floating'),
    '--geometry-radius-control': radius('control'),
    '--geometry-radius-navigation': radius('navigation'),
    '--geometry-radius-player': radius('player'),
    '--shell-radius': derived.shell,
    '--shell-inner-radius': derived.navigationItem,
    '--r-s': derived.button,
    '--r-m': derived.floatingPanel,
    '--r-l': derived.artwork,
    '--radius-sm': derived.button,
    '--radius-m': derived.floatingPanel,
    '--radius-md': derived.floatingPanel,
    '--radius-l': derived.artwork,
    '--radius-lg': derived.artwork,
  })
  const canAdjustIntensity = roles.some(role => config.overrides[role] === undefined && preset[role] !== base[role])
  return { config, values, derived, tokens, canAdjustIntensity }
}
