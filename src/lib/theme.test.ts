import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ACCENTS, THEME_BG, THEME_PRESETS, accentTokens, contrast, resolveAppearance, safeHex } from './theme'

const globalCss = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8')
const technicalBadgesCss = readFileSync(new URL('../components/TechnicalBadges.css', import.meta.url), 'utf8')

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
    expect(globalCss).toContain('--glass-edge: var(--line-strong);')
    expect(globalCss).toContain('--glass-sidebar: color-mix(in srgb, var(--sidebar-bg) 82%, transparent);')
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
