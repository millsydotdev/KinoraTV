import { describe, expect, it } from 'vitest'
import { ACCENTS, THEME_BG, THEME_PRESETS, accentTokens, contrast, safeHex } from './theme'

describe('accent tokens', () => {
  it('keeps the default dark navigation charcoal instead of pure black', () => {
    expect(THEME_PRESETS.find((preset) => preset.id === 'kinora-default')?.navHex).toBe('#080c10')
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
})
