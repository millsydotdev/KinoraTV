import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ACCENTS, ACCENT_ROLES, THEME_BG, THEME_PRESETS, accentTokens, contrast, defaultAppearance, matchesThemePreset, readableForeground, resolveAppearance, safeHex } from './theme'

const globalCss = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8')
const technicalBadgesCss = readFileSync(new URL('../components/TechnicalBadges.css', import.meta.url), 'utf8')
const derivedStateCss = [
  '../screens/Home.css', '../screens/Detail.css', '../screens/Player.css', '../components/VirtualKeyboard.css',
  '../components/QuickSearchModal.css', '../components/PlayerRecoveryStage.css', '../components/EpisodeDetailModal.css',
].map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')

describe('accent tokens', () => {
  it('keeps the default dark navigation charcoal instead of pure black', () => {
    expect(THEME_PRESETS.find((preset) => preset.id === 'kinora-default')?.navHex).toBe('#080c10')
  })

  it('keeps shared surface, border, and metadata tokens tied to the active theme', () => {
    expect(globalCss).toMatch(/--surface-selected:\s*color-mix\(in oklab, var\(--accent\) 15%, var\(--surface-2\)\)/)
    expect(globalCss).toContain('--surface-elevated: var(--surface-3);')
    expect(globalCss).toContain('--surface-card: var(--surface-1);')
    expect(globalCss).toContain('--surface-input: var(--surface-2);')
    expect(globalCss).toContain('--surface-drawer: var(--surface-2);')
    expect(globalCss).toContain('--surface-modal: var(--surface-2);')
    expect(globalCss).toContain('--surface-popover: var(--surface-2);')
    expect(globalCss).toContain('--surface-input: var(--surface-1);')
    expect(globalCss).toContain('--surface-modal: var(--surface-1);')
    expect(globalCss).toContain('--text-primary: var(--text);')
    expect(globalCss).toContain('--text-secondary: var(--text-2);')
    expect(globalCss).toContain('--text-muted: var(--text-3);')
    expect(globalCss).toContain('--text-heading: var(--text);')
    expect(globalCss).toContain('--text-metadata: var(--text-2);')
    expect(globalCss).toContain('--graphite-border: var(--line);')
    expect(globalCss).toContain('--steel-border-hover: var(--line-strong);')
    expect(globalCss).toContain('--glass-edge: color-mix(in srgb, var(--text) calc(var(--material-edge-strength, .38) * 32%), var(--line-strong));')
    expect(globalCss).toContain('--glass-sidebar: color-mix(in srgb, var(--sidebar-bg) var(--material-opacity-effective-global), transparent);')
  })

  it('uses theme tokens for technical badge colors instead of a separate light palette', () => {
    expect(technicalBadgesCss).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i)
    expect(technicalBadgesCss).not.toContain("[data-theme='light']")
    expect(technicalBadgesCss).toMatch(/\.tech-badge-catchup\s*\{[^}]*background:\s*var\(--surface-1\)/s)
  })

  for (const theme of Object.keys(THEME_BG) as (keyof typeof THEME_BG)[]) {
    for (const [name, hex] of Object.entries(ACCENTS)) {
      it(`${name} on ${theme} keeps text and button labels readable`, () => {
        const t = accentTokens(hex, theme)
        expect(contrast(t.ink, t.accent)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.text, THEME_BG[theme])).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  it('rescues an unreadable custom accent', () => {
    const t = accentTokens('#151515', 'dark')
    expect(contrast(t.text, THEME_BG.dark)).toBeGreaterThanOrEqual(4.5)
    const l = accentTokens('#fafafa', 'light')
    expect(contrast(l.text, THEME_BG.light)).toBeGreaterThanOrEqual(4.5)
  })

  it('chooses a passing foreground for #777777 and neighbouring greys', () => {
    for (let value = 0; value <= 255; value++) {
      const hex = `#${value.toString(16).padStart(2, '0').repeat(3)}`
      const ink = readableForeground([hex])
      expect(contrast(ink, hex), `${ink} on ${hex}`).toBeGreaterThanOrEqual(4.5)
    }
    expect(accentTokens('#777777', 'dark').ink).toBe('#000000')
    expect(contrast(accentTokens('#777777', 'dark').ink, '#777777')).toBeGreaterThanOrEqual(4.5)
  })

  it('passes a systematic sRGB sample with a foreground chosen for each fill', () => {
    for (let r = 0; r <= 255; r += 32) {
      for (let g = 0; g <= 255; g += 32) {
        for (let b = 0; b <= 255; b += 32) {
          const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
          expect(contrast(readableForeground([hex]), hex), hex).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('chooses contrast independently for hover, pressed, nav and progress fills', () => {
    for (const theme of Object.keys(THEME_BG) as (keyof typeof THEME_BG)[]) {
      const resolved = resolveAppearance({ theme, accent: 'custom', customAccent: '#777777' })
      for (const [fill, ink] of [
        ['--accent', '--accent-ink'], ['--accent-hover', '--accent-hover-ink'], ['--accent-pressed', '--accent-pressed-ink'],
        ['--nav-selected-fill', '--nav-selected-ink'], ['--progress-fill', '--progress-ink'], ['--slider-thumb', '--slider-thumb-ink'],
        ['--secondary-accent-fill', '--secondary-accent-ink'],
      ] as const) expect(contrast(resolved.tokens[ink]!, resolved.tokens[fill]!)).toBeGreaterThanOrEqual(4.5)
      expect(resolved.tokens['--accent-pressed']).not.toBe('')
    }
  })

  it('keeps derived interactive fills readable across themes and curated accents', () => {
    for (const theme of Object.keys(THEME_BG) as (keyof typeof THEME_BG)[]) {
      for (const accent of Object.keys(ACCENTS) as (keyof typeof ACCENTS)[]) {
        const resolved = resolveAppearance({ theme, accent, customAccent: ACCENTS[accent] })
        for (const [fill, ink] of [
          ['--accent', '--accent-ink'], ['--accent-hover', '--accent-hover-ink'], ['--accent-pressed', '--accent-pressed-ink'],
          ['--role-primary-action', '--role-primary-action-ink'], ['--role-primary-action-hover', '--role-primary-action-hover-ink'],
          ['--nav-selected-fill', '--nav-selected-ink'], ['--progress-fill', '--progress-ink'], ['--slider-thumb', '--slider-thumb-ink'],
          ['--secondary-accent-fill', '--secondary-accent-ink'], ['--cinema-accent', '--cinema-accent-ink'],
          ['--cinema-accent-hover', '--cinema-accent-hover-ink'], ['--cinema-accent-pressed', '--cinema-accent-pressed-ink'],
        ] as const) expect(contrast(resolved.tokens[ink]!, resolved.tokens[fill]!), `${theme}/${accent}: ${fill}`).toBeGreaterThanOrEqual(4.5)
        for (const fill of ['--nav-selected-fill', '--nav-selected-end-fill'] as const)
          expect(contrast(resolved.tokens['--nav-selected-ink']!, resolved.tokens[fill]!), `${theme}/${accent} nav gradient ${fill}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('pairs production hover and pressed fills with their independently resolved ink', () => {
    expect(derivedStateCss).toContain('background: var(--accent-hover);\n  color: var(--accent-hover-ink);')
    expect(derivedStateCss).toContain('background: var(--accent-pressed); color: var(--accent-pressed-ink);')
    expect(globalCss).toContain('background: var(--role-primary-action-hover); color: var(--role-primary-action-hover-ink);')
  })

  it('provides validated role overrides and distinct distribution behavior', () => {
    const base = { theme: 'dark' as const, accent: 'blue' as const, customAccent: '#2f6fd6' }
    const minimal = resolveAppearance({ ...base, appearance: { accentDistribution: 'minimal', accentIntensity: 1 } })
    const balanced = resolveAppearance({ ...base, appearance: { accentDistribution: 'balanced', accentIntensity: 1 } })
    const immersive = resolveAppearance({ ...base, appearance: { accentDistribution: 'immersive', accentIntensity: 1 } })
    const custom = resolveAppearance({ ...base, appearance: { accentDistribution: 'custom', accentIntensity: 1, roleOverrides: { navigationSelection: 0.9, primaryActions: 0.25 } } })
    expect(minimal.tokens['--nav-selected-fill']).not.toBe(balanced.tokens['--nav-selected-fill'])
    expect(immersive.tokens['--material-tint']).not.toBe('transparent')
    expect(custom.roleInfluence.navigationSelection).toBe(0.9)
    expect(custom.roleInfluence.primaryActions).toBe(0.25)
    expect(Object.keys(custom.roleInfluence).sort()).toEqual([...ACCENT_ROLES].sort())
  })

  it('derives an immersive environmental tint, lets explicit tint win, and keeps OLED black', () => {
    const base = { theme: 'dark' as const, accent: 'blue' as const, customAccent: '#2f6fd6' }
    const auto = resolveAppearance({ ...base, appearance: { accentDistribution: 'immersive', accentIntensity: 1 } })
    const explicit = resolveAppearance({ ...base, appearance: { accentDistribution: 'immersive', accentIntensity: 1, environmentTint: '#c23d79' } })
    expect(auto.tokens['--effective-environment-tint']).toBe(auto.secondary)
    expect(auto.tokens['--bg']).not.toBe('#050507')
    expect(explicit.tokens['--effective-environment-tint']).toBe('#c23d79')
    const oled = resolveAppearance({ theme: 'oled', accent: 'blue', customAccent: '#2f6fd6', appearance: { accentDistribution: 'immersive', accentIntensity: 1 } })
    expect(oled.tokens['--bg']).toBe('#000000')
  })

  it('uses generated, inherited, and explicit companion colors as distinct states', () => {
    const preset = THEME_PRESETS.find((item) => item.id === 'kinora-default')!
    const selection = { theme: preset.theme, themeMode: preset.theme, accent: preset.accent, customAccent: preset.accentHex, appearance: { ...defaultAppearance, accentIntensity: preset.glowIntensity, secondaryAccentMode: 'inherited' as const } }
    expect(matchesThemePreset(preset, selection)).toBe(true)
    expect(matchesThemePreset(preset, { ...selection, appearance: { ...selection.appearance, roleOverrides: { navigationSelection: 0.5 } } })).toBe(false)
    const inherited = resolveAppearance({ theme: preset.theme, accent: preset.accent, customAccent: preset.accentHex, appearance: selection.appearance })
    const custom = resolveAppearance({ theme: preset.theme, accent: preset.accent, customAccent: preset.accentHex, appearance: { ...selection.appearance, secondaryAccentMode: 'custom', secondaryAccent: '#4f8b78' } })
    const automatic = resolveAppearance({ theme: preset.theme, accent: preset.accent, customAccent: preset.accentHex })
    expect(inherited.secondary).toBe(preset.secondaryAccentHex.toLowerCase())
    expect(custom.secondary).toBe('#4f8b78')
    expect(automatic.secondary).not.toBe(custom.secondary)
  })

  it('rejects anything that is not a 6-digit hex colour', () => {
    expect(safeHex('#12ab9F')).toBe('#12ab9f')
    expect(safeHex('red')).toBeNull()
    expect(safeHex('#fff')).toBeNull()
    expect(safeHex('#12345g')).toBeNull()
  })

  it('keeps force-dark player surfaces and accent-independent broadcast states WCAG AA readable', () => {
    // Live broadcast pill contrast (white on crimson red, dark and light themes)
    expect(contrast('#ffffff', '#dc2626')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#ffffff', '#c81e1e')).toBeGreaterThanOrEqual(4.5)

    // Recording and delayed broadcast foreground tokens on dark player / card-media surfaces
    expect(contrast('#ff8590', '#0e1016')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#f6c453', '#0e1016')).toBeGreaterThanOrEqual(4.5)

    // Recording and delayed broadcast foreground tokens on light surface
    expect(contrast('#a61b1b', '#f4f5f8')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#7a5200', '#f4f5f8')).toBeGreaterThanOrEqual(4.5)

    // Official MPA light backing plate keeps black-ink symbols high contrast
    expect(contrast('#000000', '#f5f6f8')).toBeGreaterThanOrEqual(12)

    // Force-dark player background with primary text
    expect(contrast('#f5f5f5', '#090b10')).toBeGreaterThanOrEqual(15)
  })

  it('resolves all semantic roles for every theme and curated accent', () => {
    const required = ['--bg', '--surface', '--surface-2', '--surface-3', '--text', '--text-2', '--text-3', '--accent', '--accent-secondary', '--accent-ink', '--accent-hover', '--accent-pressed', '--accent-soft', '--accent-gradient', '--accent-glow', '--focus', '--progress-fill', '--selection-bg', '--border-standard', '--material-tint', '--cinema-bg', '--live', '--ok', '--warn', '--bad', '--info']
    for (const theme of Object.keys(THEME_BG) as (keyof typeof THEME_BG)[]) {
      for (const accent of [...Object.keys(ACCENTS), 'custom'] as (keyof typeof ACCENTS | 'custom')[]) {
        const resolved = resolveAppearance({ theme, accent, customAccent: accent === 'custom' ? '#fefefe' : '#e50d24' })
        for (const role of required) expect(resolved.tokens[role], `${theme}/${accent} missing ${role}`).toBeTruthy()
        expect(contrast(resolved.tokens['--accent-ink']!, resolved.tokens['--accent']!)).toBeGreaterThanOrEqual(4.5)
        expect(resolved.tokens['--bg-rgb']).toMatch(/^\d+ \d+ \d+$/)
      }
    }
  })

  it('keeps System as requested state while resolving OS changes without mutating preferences', () => {
    const input = { theme: 'midnight' as const, themeMode: 'system' as const, accent: 'blue' as const, customAccent: '#2f6fd6' }
    expect(resolveAppearance({ ...input, systemTheme: 'light' }).theme).toBe('light')
    expect(resolveAppearance({ ...input, systemTheme: 'dark' }).theme).toBe('dark')
    expect(input.themeMode).toBe('system')
    expect(THEME_PRESETS.every((preset) => preset.theme && preset.accentHex)).toBe(true)
  })

  it('keeps minimal, balanced and immersive accent surfaces distinct and honors overrides', () => {
    const base = { theme: 'dark' as const, accent: 'cyan' as const, customAccent: '#06b6d4' }
    const minimal = resolveAppearance({ ...base, appearance: { accentDistribution: 'minimal', accentIntensity: 1 } })
    const immersive = resolveAppearance({ ...base, appearance: { accentDistribution: 'immersive', accentIntensity: 1, environmentTint: '#d2691e', secondaryAccent: '#ec4899' } })
    expect(minimal.tokens['--surface-selected']).not.toBe(minimal.tokens['--surface-2'])
    expect(minimal.tokens['--surface-selected']).not.toBe(immersive.tokens['--surface-selected'])
    expect(immersive.tokens['--surface-selected']).not.toBe(immersive.tokens['--surface-2'])
    expect(immersive.secondary).toBe('#ec4899')
    expect(immersive.tokens['--material-tint']).toBe('#d2691e')
    expect(immersive.tokens['--live']).toBe('#dc2626')
  })

  it('makes every custom role change a live semantic token used by production CSS', () => {
    const base = { theme: 'dark' as const, accent: 'blue' as const, customAccent: '#2f6fd6' }
    const names = ['navigationSelection', 'navigationIcons', 'primaryActions', 'secondaryActions', 'contentSelection', 'progress', 'sliders', 'focus', 'environmentBackground', 'supportingSurfaces', 'glassTint', 'materialEdges', 'ambientIllumination', 'playerControls', 'menus', 'dialogs', 'notifications'] as const
    const outputs = ['--nav-selected-fill', '--nav-icon-active', '--role-primary-action', '--role-secondary-action-edge', '--surface-selected', '--progress-fill', '--slider-thumb', '--focus', '--bg', '--surface-2', '--material-tint-color', '--edge-highlight', '--ambient-illumination', '--cinema-accent', '--surface-popover', '--surface-modal', '--role-notification-accent']
    for (let index = 0; index < names.length; index++) {
      const role = names[index]!, output = outputs[index]!
      const roleOverrides = Object.fromEntries(names.map((name) => [name, name === role ? 1 : 0]))
      const changed = resolveAppearance({ ...base, appearance: { accentDistribution: 'custom', accentIntensity: 1, roleOverrides } })
      const neutral = resolveAppearance({ ...base, appearance: { accentDistribution: 'custom', accentIntensity: 1, roleOverrides: Object.fromEntries(names.map((name) => [name, 0])) } })
      expect(changed.tokens[output], role).not.toBe(neutral.tokens[output])
    }
    expect(globalCss).toContain('--surface-selected: var(--cinema-surface-selected);')
    expect(globalCss).toContain('--glass-edge: color-mix(in oklab, var(--cinema-line) 78%, var(--cinema-edge-highlight));')
  })

  it('keeps extreme custom accents in gamut and derives readable labels on every environment', () => {
    for (const theme of Object.keys(THEME_BG) as (keyof typeof THEME_BG)[]) {
      for (const customAccent of ['#000000', '#ffffff', '#ff00ff', '#00ffff', '#ffff00']) {
        const resolved = resolveAppearance({ theme, accent: 'custom', customAccent })
        expect(safeHex(resolved.tokens['--accent']!)).toBe(resolved.tokens['--accent'])
        expect(contrast(resolved.tokens['--accent-text']!, resolved.tokens['--surface-2']!)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(resolved.tokens['--accent-ink']!, resolved.tokens['--accent']!)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('provides cinema tokens to the player and its detached overlays', () => {
    expect(globalCss).toContain('.force-dark {')
    expect(globalCss).toContain('--bg: var(--cinema-bg);')
    expect(globalCss).toContain('.cinema-portal-context { display: contents; }')
    expect(globalCss).toContain('--focus: var(--cinema-focus);')
  })
})

it('publishes the neutral darkest actual role and contrast-paired inactive switch ink for custom dark/light environments',()=>{
  for(const theme of ['light','dark','oled'] as const){
    for(const customAccent of ['#fefefe','#151515','#06b6d4','#e8a33a']){
      const {tokens}=resolveAppearance({theme,accent:'custom',customAccent,appearance:{
        accentDistribution:'custom',accentIntensity:.8,environmentTint:'#7c4bb0',
        roleOverrides:{primaryActions:.73,supportingSurfaces:.64},
      }})
      const supplied=[tokens['--surface-input']!,tokens['--text-primary']!,tokens['--surface-1']!]
      const off=tokens['--switch-track-off']!,ink=tokens['--switch-track-off-ink']!
      expect(supplied).toContain(off)
      expect(contrast(off,'#ffffff')).toBe(Math.max(...supplied.map(color=>contrast(color,'#ffffff'))))
      expect(contrast(off,ink)).toBeGreaterThanOrEqual(4.5)
      // The checked rail still has the independently resolved primary-action
      // role, not a hard-coded hue or the neutral inactive selection.
      expect(contrast(tokens['--role-primary-action']!,tokens['--role-primary-action-ink']!)).toBeGreaterThanOrEqual(4.5)
    }
  }
})
