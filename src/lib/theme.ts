// Theme resolution is the single owner of runtime color tokens. Static theme CSS remains a fallback
// for pre-hydration; this resolver replaces its environmental, accent and compatibility roles.

export const ACCENTS = {
  red: '#e50d24', orange: '#f97316', amber: '#e8a33a', green: '#22c55e', teal: '#0b7d74',
  cyan: '#06b6d4', blue: '#2f6fd6', violet: '#7c4ddb', pink: '#db2777',
} as const
export type AccentName = keyof typeof ACCENTS

export const THEME_BG = {
  dark: '#14141a', midnight: '#141c2e', dim: '#28303e', slate: '#1b2332', oled: '#121212', light: '#eef0f4',
} as const
export type ThemeName = keyof typeof THEME_BG
export type ThemeMode = ThemeName | 'system'
export type AccentDistribution = 'minimal' | 'balanced' | 'immersive' | 'custom'

export const ACCENT_ROLES = [
  'navigationSelection', 'navigationIcons', 'primaryActions', 'secondaryActions', 'contentSelection',
  'progress', 'sliders', 'focus', 'environmentBackground', 'supportingSurfaces', 'glassTint',
  'materialEdges', 'ambientIllumination', 'playerControls', 'menus', 'dialogs', 'notifications',
] as const
export type AccentRole = typeof ACCENT_ROLES[number]
export type AccentRoleOverrides = Partial<Record<AccentRole, number>>
export const ACCENT_ROLE_LABELS: Record<AccentRole, string> = {
  navigationSelection: 'Navigation selection', navigationIcons: 'Navigation icons', primaryActions: 'Primary actions',
  secondaryActions: 'Supporting accents', contentSelection: 'Content selection', progress: 'Progress controls', sliders: 'Slider controls',
  focus: 'Focus indicators', environmentBackground: 'Environment tint', supportingSurfaces: 'Supporting surfaces', glassTint: 'Glass tint',
  materialEdges: 'Material edge highlights', ambientIllumination: 'Ambient illumination', playerControls: 'Player controls',
  menus: 'Menus', dialogs: 'Dialogs', notifications: 'Notifications',
}

export interface AppearanceConfig {
  accentDistribution: AccentDistribution
  accentIntensity: number
  secondaryAccentMode: 'automatic' | 'inherited' | 'custom'
  secondaryAccent: string | null
  environmentTint: string | null
  roleOverrides: AccentRoleOverrides
}

export const defaultAppearance: AppearanceConfig = {
  accentDistribution: 'balanced', accentIntensity: 0.55, secondaryAccentMode: 'automatic', secondaryAccent: null, environmentTint: null, roleOverrides: {},
}

export const SPATIAL_ENVIRONMENTS = [
  { name: 'Mineral Smoke', tint: '#b59d82', secondary: '#e0c496', description: 'Warm smoked stone and soft champagne highlights' },
  { name: 'Graphite Silver', tint: '#8ca6cc', secondary: '#c4d4ee', description: 'Cool architectural pewter and crisp silver planes' },
  { name: 'Deep Petrol', tint: '#288992', secondary: '#72d2c8', description: 'Nocturnal oceanic petrol and sea-glass depth' },
] as const

const ROLE_PROFILES: Record<Exclude<AccentDistribution, 'custom'>, Record<AccentRole, number>> = {
  minimal: { navigationSelection: 0.12, navigationIcons: 0.3, primaryActions: 1, secondaryActions: 0.2, contentSelection: 0.12, progress: 1, sliders: 0.9, focus: 1, environmentBackground: 0.04, supportingSurfaces: 0.05, glassTint: 0.08, materialEdges: 0.22, ambientIllumination: 0.02, playerControls: 0.42, menus: 0.08, dialogs: 0.06, notifications: 0.18 },
  balanced: { navigationSelection: 0.35, navigationIcons: 0.5, primaryActions: 1, secondaryActions: 0.42, contentSelection: 0.3, progress: 1, sliders: 0.92, focus: 1, environmentBackground: 0.2, supportingSurfaces: 0.18, glassTint: 0.25, materialEdges: 0.4, ambientIllumination: 0.2, playerControls: 0.65, menus: 0.25, dialogs: 0.2, notifications: 0.35 },
  immersive: { navigationSelection: 0.64, navigationIcons: 0.72, primaryActions: 1, secondaryActions: 0.7, contentSelection: 0.58, progress: 1, sliders: 0.95, focus: 1, environmentBackground: 0.82, supportingSurfaces: 0.52, glassTint: 0.62, materialEdges: 0.72, ambientIllumination: 0.55, playerControls: 0.86, menus: 0.48, dialogs: 0.4, notifications: 0.55 },
}

export function defaultAccentRoleValue(distribution: AccentDistribution, role: AccentRole) {
  return ROLE_PROFILES[distribution === 'custom' ? 'balanced' : distribution][role]
}

export function safeHex(value: string): string | null {
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null
}

type Oklch = { l: number; c: number; h: number }
const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const toHex = (channels: number[]) => `#${channels.map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')}`
const linear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const srgb = (v: number) => v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055

function toOklch(hex: string): Oklch {
  const [r, g, b] = rgb(hex).map(linear) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: L, c: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360 }
}

function fromOklch({ l, c, h }: Oklch): string {
  const radians = h * Math.PI / 180
  const a = c * Math.cos(radians), b = c * Math.sin(radians)
  const ll = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const ss = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const channels = [
    4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
    -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
    -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss,
  ]
  // Reduce chroma until the requested perceptual hue and lightness fit the sRGB gamut.
  let low = 0, high = c, result = channels
  for (let i = 0; i < 18; i++) {
    if (result.every((v) => v >= -1e-7 && v <= 1.0000001)) break
    const mid = (low + high) / 2
    const x = mid * Math.cos(radians), y = mid * Math.sin(radians)
    const xL = (l + 0.3963377774 * x + 0.2158037573 * y) ** 3
    const xM = (l - 0.1055613458 * x - 0.0638541728 * y) ** 3
    const xS = (l - 0.0894841775 * x - 1.291485548 * y) ** 3
    const next = [4.0767416621 * xL - 3.3077115913 * xM + 0.2309699292 * xS,
      -1.2684380046 * xL + 2.6097574011 * xM - 0.3413193965 * xS,
      -0.0041960863 * xL - 0.7034186147 * xM + 1.707614701 * xS]
    if (next.every((v) => v >= -1e-7 && v <= 1.0000001)) { low = mid; result = next } else high = mid
  }
  return toHex(result.map((v) => srgb(clamp(v))))
}

function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = rgb(hex).map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

const INK_NEAR_BLACK = '#111318'
const INK_BLACK = '#000000'
const INK_WHITE = '#ffffff'

export function readableForeground(backgrounds: string[], minimum = 4.5) {
  const candidates = [INK_NEAR_BLACK, INK_WHITE, INK_BLACK]
  const best = candidates
    .map((color) => ({ color, ratio: Math.min(...backgrounds.map((background) => contrast(color, background))) }))
    .sort((a, b) => b.ratio - a.ratio)
  const preferred = best.find((item) => item.color !== INK_BLACK && item.ratio >= minimum)
  return (preferred ?? best[0]!).color
}

function resolvedRoleInfluence(distribution: AccentDistribution, overrides: AccentRoleOverrides = {}) {
  return Object.fromEntries(ACCENT_ROLES.map((role) => [
    role,
    typeof overrides[role] === 'number' && Number.isFinite(overrides[role])
      ? clamp(overrides[role]!)
      : defaultAccentRoleValue(distribution, role),
  ])) as Record<AccentRole, number>
}

function readableAccent(accent: string, surface: string) {
  const source = toOklch(accent)
  const candidates = [fromOklch({ ...source, l: 0 }), fromOklch({ ...source, l: 1 })]
  const target = candidates.sort((a, b) => contrast(b, surface) - contrast(a, surface))[0]!
  if (contrast(accent, surface) >= 4.5) return accent
  let low = Math.min(source.l, toOklch(target).l), high = Math.max(source.l, toOklch(target).l)
  const towardLight = toOklch(target).l > source.l
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    const candidate = fromOklch({ ...source, l: mid })
    if (contrast(candidate, surface) >= 4.5) {
      if (towardLight) high = mid; else low = mid
    } else if (towardLight) low = mid; else high = mid
  }
  return fromOklch({ ...source, l: towardLight ? high : low })
}

export function accentTokens(accent: string, theme: ThemeName) {
  const bg = THEME_BG[theme]
  const ink = readableForeground([accent])
  const text = readableAccent(accent, bg)
  return { accent, ink, text }
}

export interface ThemePreset {
  id: string; name: string; description: string; theme: ThemeName; accent: AccentName | 'custom'
  accentHex: string; secondaryAccentHex: string; bgHex: string; surfaceHex: string; navHex: string; glowIntensity: number
  profile?: 'spatial' | 'classic'
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'spatial-glass', name: 'Spatial Glass', description: 'Mineral night tones, soft amber highlights and selective translucent surfaces.', theme: 'slate', accent: 'teal', accentHex: '#0b7d74', secondaryAccentHex: '#d5bd98', bgHex: '#0b0f17', surfaceHex: '#131924', navHex: '#07090f', glowIntensity: 0.62, profile: 'spatial' },
  { id: 'kinora-classic', name: 'Kinora Classic', description: 'The familiar black, graphite and Kinora red palette with refined controls.', theme: 'dark', accent: 'red', accentHex: '#e50d24', secondaryAccentHex: '#FF253B', bgHex: '#050507', surfaceHex: '#0e0e12', navHex: '#080c10', glowIntensity: 0.55, profile: 'classic' },
  { id: 'kinora-default', name: 'Kinora Red', description: 'Legacy Kinora red palette retained for saved appearance compatibility.', theme: 'dark', accent: 'red', accentHex: '#e50d24', secondaryAccentHex: '#FF253B', bgHex: '#050507', surfaceHex: '#0e0e12', navHex: '#080c10', glowIntensity: 1 },
  { id: 'midnight-slate', name: 'Midnight', description: 'Refined deep navy and cobalt blue palette designed for late-night viewing.', theme: 'midnight', accent: 'blue', accentHex: '#2f6fd6', secondaryAccentHex: '#60a5fa', bgHex: '#060913', surfaceHex: '#0d121f', navHex: '#03050a', glowIntensity: 0.9 },
  { id: 'dim-charcoal', name: 'Dim Graphite', description: 'Warm graphite surfaces and amber warmth for comfortable ambient viewing.', theme: 'dim', accent: 'amber', accentHex: '#e8a33a', secondaryAccentHex: '#fbbf24', bgHex: '#181c24', surfaceHex: '#202632', navHex: '#14171e', glowIntensity: 0.85 },
  { id: 'slate-cinema', name: 'Mineral Slate', description: 'Cool mineral slate and teal elegance with balanced contrast.', theme: 'slate', accent: 'teal', accentHex: '#0b7d74', secondaryAccentHex: '#34d399', bgHex: '#0b0f17', surfaceHex: '#131924', navHex: '#07090f', glowIntensity: 0.85 },
  { id: 'pure-oled', name: 'OLED Pure Black', description: 'True absolute black for OLED and Mini-LED panels with zero light bleed.', theme: 'oled', accent: 'red', accentHex: '#e50d24', secondaryAccentHex: '#ff253b', bgHex: '#000000', surfaceHex: '#0a0a0a', navHex: '#000000', glowIntensity: 1 },
  { id: 'violet-night', name: 'Purple Haze', description: 'Atmospheric violet and deep amethyst over dark slate.', theme: 'dark', accent: 'violet', accentHex: '#7c4ddb', secondaryAccentHex: '#a78bfa', bgHex: '#0a0812', surfaceHex: '#151222', navHex: '#000000', glowIntensity: 0.95 },
  { id: 'ocean-cyan', name: 'Ocean', description: 'Cool cyan and deep marine blue surfaces.', theme: 'midnight', accent: 'cyan', accentHex: '#06b6d4', secondaryAccentHex: '#38bdf8', bgHex: '#070b0f', surfaceHex: '#0f1720', navHex: '#000000', glowIntensity: 0.9 },
]

export function matchesThemePreset(preset: ThemePreset, selection: {
  theme: ThemeName; themeMode: ThemeMode; accent: AccentName | 'custom'; customAccent: string; appearance: Partial<AppearanceConfig>
}) {
  const appearance = { ...defaultAppearance, ...selection.appearance }
  return selection.theme === preset.theme && selection.themeMode === preset.theme && selection.accent === preset.accent &&
    (preset.accent !== 'custom' || safeHex(selection.customAccent) === preset.accentHex.toLowerCase()) &&
    appearance.accentDistribution === 'balanced' && appearance.accentIntensity === preset.glowIntensity &&
    appearance.secondaryAccentMode === 'inherited' && appearance.environmentTint === null &&
    Object.keys(appearance.roleOverrides).length === 0
}

type Environment = { bg: string; nav: string; surface: string; surface2: string; surface3: string; text: string; text2: string; text3: string; line: string; lineStrong: string; shadow: string }
const ENVIRONMENTS: Record<ThemeName, Environment> = {
  dark: { bg: '#050507', nav: '#080c10', surface: '#0e0e12', surface2: '#14141a', surface3: '#1a1a22', text: '#f5f5f5', text2: '#b4b7bd', text3: '#858a93', line: 'rgba(255,255,255,.07)', lineStrong: 'rgba(255,255,255,.12)', shadow: '0 18px 44px rgba(0,0,0,.65)' },
  midnight: { bg: '#060913', nav: '#03050a', surface: '#0d121f', surface2: '#141c2e', surface3: '#1c263d', text: '#f1f5fc', text2: '#b0c0d8', text3: '#7b8fae', line: 'rgba(140,170,230,.08)', lineStrong: 'rgba(140,170,230,.14)', shadow: '0 18px 44px rgba(0,0,0,.65)' },
  dim: { bg: '#181c24', nav: '#14171e', surface: '#202632', surface2: '#28303e', surface3: '#323c4d', text: '#f1f3f6', text2: '#c0c7d1', text3: '#a6aeba', line: 'rgba(210,220,240,.09)', lineStrong: 'rgba(210,220,240,.16)', shadow: '0 18px 44px rgba(0,0,0,.5)' },
  slate: { bg: '#0b0f17', nav: '#07090f', surface: '#131924', surface2: '#1b2332', surface3: '#242e40', text: '#f2f5f9', text2: '#b8c4d4', text3: '#8fa0b7', line: 'rgba(180,200,225,.08)', lineStrong: 'rgba(180,200,225,.14)', shadow: '0 18px 44px rgba(0,0,0,.6)' },
  oled: { bg: '#000000', nav: '#000000', surface: '#0a0a0a', surface2: '#121212', surface3: '#1a1a1a', text: '#ffffff', text2: '#b8b8b8', text3: '#888888', line: 'rgba(255,255,255,.08)', lineStrong: 'rgba(255,255,255,.14)', shadow: '0 18px 44px rgba(0,0,0,.9)' },
  light: { bg: '#f4f5f8', nav: '#ffffff', surface: '#ffffff', surface2: '#eef0f4', surface3: '#e3e6ec', text: '#141821', text2: '#475062', text3: '#525b6b', line: 'rgba(20,30,50,.1)', lineStrong: 'rgba(20,30,50,.2)', shadow: '0 18px 44px rgba(20,30,50,.16)' },
}

export interface AppearanceInput {
  theme: ThemeName; themeMode?: ThemeMode; accent: AccentName | 'custom'; customAccent: string
  appearance?: Partial<AppearanceConfig>; systemTheme?: 'dark' | 'light'
}

const rgbTriplet = (hex: string) => rgb(hex).map((v) => Math.round(v * 255)).join(' ')
const mixOklch = (a: string, b: string, amount: number) => {
  const x = toOklch(a), y = toOklch(b)
  const t = clamp(amount)
  // Preserve exact endpoints. For near-neutral colours, the hue chosen for
  // interpolation may come from the other operand; letting that hue leak at
  // t=0 recolours ostensibly disabled roles such as a zero-tint Menu.
  if (t === 0) return a
  if (t === 1) return b
  const h0 = x.c < 0.02 ? y.h : x.h
  const h1 = y.c < 0.02 ? x.h : y.h
  const hueDelta = ((h1 - h0 + 540) % 360) - 180
  return fromOklch({ l: x.l + (y.l - x.l) * t, c: x.c + (y.c - x.c) * t, h: (h0 + hueDelta * t + 360) % 360 })
}

export function resolveAppearance(input: AppearanceInput) {
  const mode = input.themeMode ?? input.theme
  const theme: ThemeName = mode === 'system' ? input.systemTheme ?? input.theme : mode
  const config = { ...defaultAppearance, ...input.appearance }
  if (input.appearance?.secondaryAccentMode === undefined && safeHex(input.appearance?.secondaryAccent ?? '')) config.secondaryAccentMode = 'custom'
  const accent = input.accent === 'custom' ? safeHex(input.customAccent) ?? ACCENTS.red : ACCENTS[input.accent]
  const env = { ...ENVIRONMENTS[theme] }
  const tint = safeHex(config.environmentTint ?? '')
  const intensity = clamp(Number.isFinite(config.accentIntensity) ? config.accentIntensity : defaultAppearance.accentIntensity)
  const distribution = ['minimal', 'balanced', 'immersive', 'custom'].includes(config.accentDistribution) ? config.accentDistribution : 'balanced'
  const preset = THEME_PRESETS.find((item) => item.theme === theme && item.accent === input.accent && (item.accent !== 'custom' || item.accentHex.toLowerCase() === safeHex(input.customAccent)))
  const generatedSecondary = fromOklch({ ...toOklch(accent), h: (toOklch(accent).h + 38) % 360, c: toOklch(accent).c * 0.8 })
  const secondary = config.secondaryAccentMode === 'custom'
    ? safeHex(config.secondaryAccent ?? '') ?? generatedSecondary
    : config.secondaryAccentMode === 'inherited' ? preset?.secondaryAccentHex.toLowerCase() ?? generatedSecondary : generatedSecondary
  const roleInfluence = resolvedRoleInfluence(distribution, config.roleOverrides)
  const role = (name: AccentRole) => roleInfluence[name] * (['primaryActions', 'progress', 'sliders', 'focus'].includes(name) ? 1 : intensity)
  const effectiveTint = tint ?? (distribution === 'immersive' || distribution === 'custom' ? secondary : null)
  const tintBase = tint
    ? distribution === 'minimal' ? 0.12 : distribution === 'immersive' ? 0.28 : 0.22
    : distribution === 'immersive' || distribution === 'custom' ? 0.08 : 0
  const tintAmount = (name: AccentRole) => tintBase * role(name)
  const surfaceTintAmount = tint
    ? (theme === 'light' ? 0.08 : 0.16) * (0.35 + role('supportingSurfaces') * 0.65)
    : tintAmount('supportingSurfaces')
  const tone = (hex: string, name: AccentRole = 'supportingSurfaces') => effectiveTint && tintAmount(name) > 0
    ? mixOklch(hex, effectiveTint, name === 'supportingSurfaces' ? surfaceTintAmount : tintAmount(name))
    : hex
  // OLED's black canvas changes only for an explicit user tint; automatic Immersive tint stays on surfaces.
  const background = theme === 'oled' && !tint ? env.bg : tone(env.bg, 'environmentBackground')
  const surface = tone(env.surface)
  const surface2 = tone(env.surface2)
  const surface3 = tone(env.surface3)
  const accentOnSurface = readableAccent(accent, surface2)
  const accentSurface = mixOklch(surface2, accent, 0.02 + role('contentSelection') * 0.12)
  const ink = readableForeground([accent])
  // Move hover and pressed fills toward the chosen ink's opposite extreme, never beyond the sRGB range.
  const stateExtreme = ink === INK_WHITE ? INK_BLACK : INK_WHITE
  const hover = mixOklch(accent, stateExtreme, 0.08)
  const press = mixOklch(accent, stateExtreme, 0.14)
  const hoverInk = readableForeground([hover])
  const pressInk = readableForeground([press])
  const gradientInk = readableForeground([accent, ...Array.from({ length: 11 }, (_, i) => mixOklch(accent, press, (i + 1) / 12)), press])
  const navSelectedFill = mixOklch(surface2, accent, role('navigationSelection'))
  const navInitialInk = readableForeground([navSelectedFill])
  const navSelectedEnd = mixOklch(navSelectedFill, navInitialInk === INK_WHITE ? INK_BLACK : INK_WHITE, 0.08)
  const navSelectedInk = readableForeground([navSelectedFill, ...Array.from({ length: 11 }, (_, i) => mixOklch(navSelectedFill, navSelectedEnd, (i + 1) / 12)), navSelectedEnd])
  const progressFill = mixOklch(surface3, accent, role('progress'))
  const sliderThumb = mixOklch(env.text2, accent, role('sliders'))
  // An inactive switch is neutral, distinct from its checked action role.
  // Choose the darkest actual supplied surface/text role, not a fixed black
  // or an unrelated accent. Both the semantic fallback and lens sample it.
  const switchTrackOff = [surface2, env.text, surface].sort((a, b) => luminance(a) - luminance(b))[0]!
  // The larger setting switch has its own neutral material role. On light
  // surfaces derive it from the untinted environment's light/dark endpoints,
  // not the accent-tinted supporting surface (which can impart a green cast).
  // Keep a luminance margin for the actual pearl lens and never change the
  // existing compact indicator or checked action role.
  const settingRailNeutral = (value: string) => fromOklch({ ...toOklch(value), c: 0.008 })
  const settingRailLow = settingRailNeutral(env.text)
  const settingRailHigh = settingRailNeutral(env.surface)
  let settingSwitchTrackOff = switchTrackOff
  if (theme === 'light') {
    for (let step = 48; step >= 0; step--) {
      const candidate = mixOklch(settingRailLow, settingRailHigh, step / 100)
      if (contrast(candidate, '#f7f9fc') >= 5) {
        settingSwitchTrackOff = candidate
        break
      }
    }
  }
  const focusBase = mixOklch(accent, env.text, 1 - roleInfluence.focus)
  const focus = readableAccent(focusBase, surface2)
  const secondaryFill = mixOklch(surface3, secondary, role('secondaryActions'))
  const materialTint = effectiveTint ?? secondary
  const canvasLight = mixOklch(background, tint ?? secondary, theme === 'light' ? 0.24 : 0.48)
  const canvasMid = mixOklch(background, effectiveTint ?? secondary, theme === 'light' ? 0.15 : 0.30)
  const canvasFill = mixOklch(background, secondary, theme === 'light' ? 0.12 : 0.24)
  const canvasSheen = `color-mix(in oklab, ${effectiveTint ?? secondary} ${theme === 'light' ? 12 : 16}%, transparent)`
  const effectiveGlassTint = mixOklch(surface2, materialTint, Math.min(0.28, (0.06 + role('glassTint') * 0.22) * Math.max(0.45, intensity)))
  const secondaryInk = readableForeground([secondaryFill])
  const darkEnv = ENVIRONMENTS.dark
  const cinemaAccent = mixOklch(accent, darkEnv.surface, 1 - role('playerControls'))
  const cinemaInk = readableForeground([cinemaAccent])
  const cinemaExtreme = cinemaInk === INK_WHITE ? INK_BLACK : INK_WHITE
  const cinemaHover = mixOklch(cinemaAccent, cinemaExtreme, 0.08)
  const cinemaPress = mixOklch(cinemaAccent, cinemaExtreme, 0.14)
  const cinemaSecondary = readableAccent(mixOklch(secondary, darkEnv.surface, 1 - role('playerControls')), darkEnv.surface2)
  const cinemaPrimary = mixOklch(darkEnv.surface3, accent, role('primaryActions'))
  const cinemaPrimaryInk = readableForeground([cinemaPrimary])
  const cinemaPrimaryHover = mixOklch(cinemaPrimary, cinemaPrimaryInk === INK_WHITE ? INK_BLACK : INK_WHITE, 0.08)
  const cinemaPrimaryPress = mixOklch(cinemaPrimary, cinemaPrimaryInk === INK_WHITE ? INK_BLACK : INK_WHITE, 0.14)
  const cinemaNavFill = mixOklch(darkEnv.surface2, cinemaAccent, role('navigationSelection'))
  const cinemaProgress = mixOklch(darkEnv.surface3, cinemaAccent, role('progress'))
  const cinemaSlider = mixOklch(darkEnv.text2, cinemaAccent, role('sliders'))
  const cinemaEdge = mixOklch(darkEnv.text3, cinemaSecondary, role('materialEdges') * 0.45)
  const ambientPercent = Math.round((2 + role('ambientIllumination') * 18) * intensity)
  const ambient = ambientPercent < 1 ? 'transparent' : `color-mix(in oklab, ${materialTint} ${ambientPercent}%, transparent)`
  const cinemaAmbient = ambientPercent < 1 ? 'transparent' : `color-mix(in oklab, ${cinemaSecondary} ${ambientPercent}%, transparent)`
  const tokens: Record<string, string> = {
    '--bg': background, '--bg-rgb': rgbTriplet(background), '--bg-app': background, '--main-bg': background,
    '--nav': tone(env.nav), '--sidebar-bg': tone(env.nav), '--surface': surface, '--surface-1': surface,
    '--surface-2': surface2, '--surface-3': surface3, '--raised': surface3, '--text': env.text,
    '--text-2': env.text2, '--text-3': env.text3, '--line': env.line, '--line-strong': env.lineStrong,
    '--shadow': env.shadow, '--mix-to': theme === 'light' ? '#000000' : '#ffffff',
    '--card-shadow': `0 10px 28px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} ${theme === 'light' ? '14%' : '55%'}, transparent)`,
    '--shadow-modal': `0 24px 64px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} ${theme === 'light' ? '20%' : '65%'}, transparent)`,
    '--shadow-card': 'var(--card-shadow)',
    '--elevation-1': `0 2px 8px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} 30%, transparent)`,
    '--elevation-2': `0 8px 24px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} 45%, transparent)`,
    '--elevation-3': `0 20px 48px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} 60%, transparent)`,
    '--elevation-float': `0 14px 36px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} 52%, transparent)`,
    '--elevation-modal': `0 24px 64px color-mix(in srgb, ${theme === 'light' ? '#141e32' : '#000000'} 68%, transparent)`,
    '--specular-top': theme === 'light' ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.08)',
    '--header-bg': `color-mix(in srgb, ${surface} 88%, transparent)`,
    '--hero-bg': background, '--overlay-bg': `color-mix(in srgb, ${background} 85%, #000000)`,
    '--canvas-light': canvasLight, '--canvas-mid': canvasMid, '--canvas-fill': canvasFill, '--canvas-sheen': canvasSheen,
    '--accent': accent, '--accent-rgb': rgbTriplet(accent), '--accent-primary': accent,
    '--accent-secondary': secondary, '--accent-ink': ink, '--accent-contrast': ink,
    '--accent-hover-ink': hoverInk, '--accent-pressed-ink': pressInk,
    '--accent-gradient-ink': gradientInk, '--secondary-accent-fill': secondaryFill, '--secondary-accent-ink': secondaryInk,
    '--accent-text': accentOnSurface, '--accent-light': accentOnSurface, '--accent-hover': hover,
    '--accent-active': press, '--accent-pressed': press, '--accent-selected': accent,
    '--accent-soft': `color-mix(in oklab, ${accent} ${Math.round(4 + role('navigationSelection') * intensity * 22)}%, transparent)`,
    '--accent-deep': mixOklch(accent, surface, 0.42), '--accent-gradient': `linear-gradient(90deg, ${accent} 0%, ${press} 100%)`,
    '--accent-glow': `0 0 ${Math.round(10 + intensity * 16)}px color-mix(in oklab, ${accent} ${Math.round(20 + intensity * 35)}%, transparent)`,
    '--focus': focus, '--focus-ring-color': focus, '--focus-ring': `0 0 0 2px ${focus}`,
    '--progress-fill': progressFill, '--progress-ink': readableForeground([progressFill]),
    '--nav-selected-fill': navSelectedFill, '--nav-selected-ink': navSelectedInk,
    '--nav-selected-end-fill': navSelectedEnd,
    '--nav-selected-bg': `linear-gradient(90deg, ${navSelectedFill} 0%, ${navSelectedEnd} 100%)`,
    '--nav-icon-active': readableAccent(mixOklch(env.text2, accent, role('navigationIcons')), surface2),
    '--surface-selected': accentSurface, '--surface-elevated': surface3, '--surface-card': surface,
    '--surface-input': surface2, '--surface-drawer': surface2,
    '--surface-modal': mixOklch(surface2, accent, role('dialogs') * 0.08),
    '--surface-popover': mixOklch(surface2, accent, role('menus') * 0.1),
    '--role-primary-action': mixOklch(surface3, accent, role('primaryActions')),
    '--role-primary-action-ink': readableForeground([mixOklch(surface3, accent, role('primaryActions'))]),
    '--role-primary-action-hover': mixOklch(mixOklch(surface3, accent, role('primaryActions')), stateExtreme, 0.08),
    '--role-primary-action-hover-ink': readableForeground([mixOklch(mixOklch(surface3, accent, role('primaryActions')), stateExtreme, 0.08)]),
    '--role-secondary-action': secondaryFill, '--role-secondary-action-ink': secondaryInk,
    '--role-secondary-action-edge': mixOklch(env.text3, secondary, role('secondaryActions') * 0.45),
    '--role-content-selection': accentSurface,
    '--role-menu-selection': mixOklch(surface2, accent, role('menus') * 0.2),
    '--role-dialog-selection': mixOklch(surface2, accent, role('dialogs') * 0.18),
    '--role-notification-accent': mixOklch(accent, secondary, role('notifications') * 0.25),
    '--role-supporting-surface': mixOklch(surface2, secondary, role('supportingSurfaces') * 0.16),
    '--switch-track-off': switchTrackOff, '--switch-track-off-ink': readableForeground([switchTrackOff]),
    '--setting-switch-track-off': settingSwitchTrackOff, '--setting-switch-track-off-ink': readableForeground([settingSwitchTrackOff]),
    '--slider-thumb': sliderThumb, '--slider-thumb-ink': readableForeground([sliderThumb]),
    '--slider-thumb-border': readableForeground([sliderThumb], 3),
    '--cinema-accent': cinemaAccent, '--cinema-accent-ink': cinemaInk,
    '--cinema-accent-hover': cinemaHover, '--cinema-accent-hover-ink': readableForeground([cinemaHover]),
    '--cinema-accent-pressed': cinemaPress, '--cinema-accent-pressed-ink': readableForeground([cinemaPress]),
    '--cinema-secondary': cinemaSecondary,
    '--cinema-role-primary-action': cinemaPrimary, '--cinema-role-primary-action-ink': cinemaPrimaryInk,
    '--cinema-role-primary-action-hover': cinemaPrimaryHover, '--cinema-role-primary-action-hover-ink': readableForeground([cinemaPrimaryHover]),
    '--cinema-role-primary-action-pressed': cinemaPrimaryPress, '--cinema-role-primary-action-pressed-ink': readableForeground([cinemaPrimaryPress]),
    '--cinema-role-secondary-action-edge': mixOklch(darkEnv.text3, cinemaSecondary, role('secondaryActions') * 0.45),
    '--cinema-nav-selected-fill': cinemaNavFill, '--cinema-nav-selected-ink': readableForeground([cinemaNavFill]),
    '--cinema-progress-fill': cinemaProgress, '--cinema-progress-ink': readableForeground([cinemaProgress]),
    '--cinema-slider-thumb': cinemaSlider, '--cinema-slider-thumb-ink': readableForeground([cinemaSlider]),
    '--cinema-surface-modal': mixOklch(darkEnv.surface2, cinemaAccent, role('dialogs') * 0.08),
    '--cinema-surface-popover': mixOklch(darkEnv.surface2, cinemaAccent, role('menus') * 0.1),
    '--cinema-edge-highlight': cinemaEdge, '--cinema-ambient-illumination': cinemaAmbient,
    '--cinema-surface-selected': mixOklch(darkEnv.surface2, cinemaAccent, role('contentSelection') * 0.6),
    '--cinema-ok': '#3ecf8e', '--cinema-warn': '#f2b84b', '--cinema-bad': '#ff7070', '--cinema-info': '#7db8ff',
    '--cinema-selection-bg': `color-mix(in oklab, ${cinemaAccent} ${Math.round(role('contentSelection') * 28)}%, transparent)`,
    '--text-primary': env.text, '--text-secondary': env.text2, '--text-muted': env.text3,
    '--text-disabled': env.text3, '--text-heading': env.text, '--text-link': accentOnSurface,
    '--border-subtle': env.line, '--border-standard': env.lineStrong, '--border-accent': accent,
    '--graphite-border': env.line, '--strong-divider': env.lineStrong, '--steel-border': env.line,
    '--steel-border-hover': env.lineStrong, '--border-strong': `color-mix(in oklab, ${env.lineStrong} 80%, ${env.text})`,
    '--cool-highlight': theme === 'light' ? 'rgba(20,30,50,.04)' : 'rgba(255,255,255,.05)',
    '--state-hover': `color-mix(in oklab, ${env.text} ${theme === 'light' ? 5 : 8}%, transparent)`,
    '--state-active': `color-mix(in oklab, ${env.text} ${theme === 'light' ? 10 : 14}%, transparent)`,
    '--state-disabled': `color-mix(in oklab, ${env.text} 4%, transparent)`,
    '--state-error': theme === 'light' ? '#b42318' : '#ff7070', '--state-warning': theme === 'light' ? '#8a5a00' : '#f2b84b',
    '--state-success': theme === 'light' ? '#12754a' : '#3ecf8e',
    '--selection-bg': `color-mix(in oklab, ${accent} ${Math.round(role('contentSelection') * 28)}%, transparent)`, '--selection-fg': env.text,
    '--slider-track': env.lineStrong, '--icon-fg': env.text2, '--icon-active': readableAccent(mixOklch(env.text2, accent, role('navigationIcons')), surface2),
    '--material-tint': materialTint ?? 'transparent', '--material-tint-color': effectiveGlassTint, '--effective-environment-tint': effectiveTint ?? 'transparent',
    '--edge-highlight': mixOklch(env.text, secondary, role('materialEdges') * intensity * 0.3),
    '--ambient-illumination': ambient,
    '--shadow-tint': theme === 'light' ? 'rgba(20,30,50,.16)' : 'rgba(0,0,0,.65)',
    '--cinema-bg': darkEnv.bg, '--cinema-bg-rgb': rgbTriplet(darkEnv.bg), '--cinema-nav': darkEnv.nav, '--cinema-surface': darkEnv.surface,
    '--cinema-surface-2': darkEnv.surface2, '--cinema-surface-3': darkEnv.surface3,
    '--cinema-text': darkEnv.text, '--cinema-text-2': darkEnv.text2, '--cinema-text-3': darkEnv.text3,
    '--cinema-shadow': darkEnv.shadow, '--cinema-card-shadow': '0 10px 28px rgba(0,0,0,.55)', '--cinema-specular-top': 'rgba(255,255,255,.08)',
    '--cinema-focus': readableAccent(mixOklch(accent, darkEnv.text, 1 - roleInfluence.focus), darkEnv.surface2), '--cinema-line': darkEnv.lineStrong,
    '--live': '#dc2626', '--broadcast-live-bg': '#dc2626', '--broadcast-live-ink': '#ffffff',
    '--ok': theme === 'light' ? '#12754a' : '#3ecf8e', '--warn': theme === 'light' ? '#8a5a00' : '#f2b84b',
    '--bad': theme === 'light' ? '#b42318' : '#ff7070', '--info': theme === 'light' ? '#1d5fb8' : '#7db8ff',
  }
  // Keep legacy aliases derived from the semantic roles so existing consumers follow the same palette.
  for (const [alias, role] of Object.entries({ '--fg': '--text-primary', '--fg-muted': '--text-secondary', '--fg-dim': '--text-muted', '--muted': '--text-muted', '--text-faint': '--text-muted', '--text-tertiary': '--text-muted', '--border': '--border-standard', '--border-color': '--border-standard', '--border-hover': '--border-standard', '--border-focus': '--focus', '--border-medium': '--border-standard', '--line-subtle': '--border-subtle', '--surface-hover': '--surface-2', '--surface-low': '--surface-1', '--surface-lowest': '--bg', '--surface-pop': '--surface-popover', '--surface-4': '--surface-3', '--panel': '--surface', '--card': '--surface-card', '--bg-card': '--surface-card', '--card-bg': '--surface-card', '--primary': '--accent', '--positive': '--ok', '--negative': '--bad', '--danger': '--bad', '--accent-contrast': '--accent-ink' })) tokens[alias] = `var(${role})`
  return { mode, theme, accent, secondary, distribution, intensity, roleInfluence, tokens }
}

/** Publish only the actual changed inline tokens. Do not cache a prior draft:
 * another appearance owner can have republished these same properties. Read
 * the current physical declaration and priority before each write. */
export function publishAppearanceTokens(el: HTMLElement, tokens: Record<string, string>) {
  const style = el.style
  for (const [name, value] of Object.entries(tokens)) {
    if (style.getPropertyValue(name) !== value || style.getPropertyPriority(name) !== '') {
      style.setProperty(name, value)
    }
  }
}

/** A complete Settings preview changes many custom properties at once. Some
 * CSSOM implementations serialize the whole inline declaration per property.
 * Admit one atomic publication only for a fully witnessed simple custom
 * declaration; preserve exact foreign declaration slices, order and priority.
 * Unqualified/shared standard CSS uses the original property-by-property path. */
export function publishAppearanceTokenTransaction(el: HTMLElement, tokens: Record<string, string>) {
  const ordinary = () => publishAppearanceTokens(el, tokens)
  const style = el.style
  const before = style.cssText
  const raw = el.getAttribute('style') ?? ''
  // Never normalize another writer's raw declaration, even if its effective
  // CSSOM appears equivalent. The ordinary writer retains its own behavior.
  if (raw !== before) return ordinary()
  const validName = (name: string) => /^--[A-Za-z0-9-]+$/.test(name)
  const validValue = (value: string) => value.length > 0 && value === value.trim() &&
    !/[\\;{}!\u0000-\u001f]/.test(value) && !value.includes('/*') && !value.includes('*/')
  const requested = new Map(Object.entries(tokens))
  if ([...requested].some(([name, value]) => !validName(name) || !validValue(value))) return ordinary()
  const rows: Array<{ name: string; value: string; priority: string; bytes: string }> = []
  const names = new Set<string>()
  if (before) {
    if (!before.endsWith(';')) return ordinary()
    for (const bytes of before.slice(0, -1).split('; ')) {
      const match = /^(--[A-Za-z0-9-]+): (.+)$/.exec(bytes)
      if (!match) return ordinary()
      const [, name, declaration] = match
      if (!name || !declaration || names.has(name)) return ordinary()
      const priority = declaration.endsWith(' !important') ? 'important' : ''
      const value = priority ? declaration.slice(0, -' !important'.length) : declaration
      if (!validValue(value) || style.getPropertyValue(name) !== value || style.getPropertyPriority(name) !== priority)
        return ordinary()
      names.add(name)
      rows.push({ name, value, priority, bytes: bytes + ';' })
    }
  }
  if (style.length !== rows.length) return ordinary()

  // Keep every physically witnessed unowned/unchanged declaration verbatim
  // and in its prior position. Missing requested names append in order.
  const next = rows.map(row => {
    const value = requested.get(row.name)
    return value === undefined || (value === row.value && row.priority === '') ? row :
      { name: row.name, value, priority: '', bytes: row.name + ': ' + value + ';' }
  })
  for (const [name, value] of requested) if (!names.has(name))
    next.push({ name, value, priority: '', bytes: name + ': ' + value + ';' })
  const candidate = next.map(row => row.bytes).join(' ')
  if (candidate === before) return

  // Real same-document CSSOM validates the full candidate, not a hand parser
  // or a cached palette. It must round-trip all bytes, values and priorities.
  const probe = el.ownerDocument.createElement('span')
  probe.style.cssText = candidate
  if (probe.style.cssText !== candidate || probe.style.length !== next.length ||
      next.some(row => probe.style.getPropertyValue(row.name) !== row.value ||
        probe.style.getPropertyPriority(row.name) !== row.priority)) return ordinary()
  if (style.cssText !== before || (el.getAttribute('style') ?? '') !== raw) return ordinary()
  style.cssText = candidate
  // No previous declaration is restored on uncertainty: a newer external
  // owner must not be overwritten. Revert only to the existing owned-token
  // writer if the live CSSOM did not publish the checked candidate exactly.
  if (style.cssText !== candidate || (el.getAttribute('style') ?? '') !== candidate ||
      style.length !== next.length || next.some(row => style.getPropertyValue(row.name) !== row.value ||
        style.getPropertyPriority(row.name) !== row.priority)) ordinary()
}

export function applyThemeTokensToElement(el: HTMLElement, theme: ThemeName, accent: AccentName | 'custom', customAccent: string, appearance?: Partial<AppearanceConfig>, themeMode?: ThemeMode, systemTheme?: 'dark' | 'light') {
  const resolved = resolveAppearance({ theme, themeMode, accent, customAccent, appearance, systemTheme })
  if (el.dataset.theme !== resolved.theme) el.dataset.theme = resolved.theme
  publishAppearanceTokens(el, resolved.tokens)
  return resolved
}
