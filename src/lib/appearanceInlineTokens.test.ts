// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { applyInlineAppearanceTokens } from './appearanceInlineTokens'

it('publishes generated tokens without dropping unrelated CSS or retaining old priorities', () => {
  const el = document.createElement('div')
  el.style.setProperty('color', 'red', 'important')
  el.style.setProperty('--unrelated', '"quoted value"', 'important')
  el.style.setProperty('--accent', '#111', 'important')
  el.style.setProperty('--retired', 'old')
  applyInlineAppearanceTokens(el, { '--accent': '#222', '--retired': '', '--added': 'var(--unrelated)' })
  expect(el.style.getPropertyValue('color')).toBe('red')
  expect(el.style.getPropertyPriority('color')).toBe('important')
  expect(el.style.getPropertyValue('--unrelated')).toBe('"quoted value"')
  expect(el.style.getPropertyPriority('--unrelated')).toBe('important')
  expect(el.style.getPropertyValue('--accent')).toBe('#222')
  expect(el.style.getPropertyPriority('--accent')).toBe('')
  expect(el.style.getPropertyValue('--retired')).toBe('')
  expect(el.style.getPropertyValue('--added')).toBe('var(--unrelated)')
  const before = el.getAttribute('style')
  applyInlineAppearanceTokens(el, { '--accent': '#222', '--retired': '', '--added': 'var(--unrelated)' })
  expect(el.getAttribute('style')).toBe(before)
})

it('falls back to real direct CSS declarations if constructed stylesheets are unavailable', () => {
  const el = document.createElement('div')
  const unavailable = vi.spyOn(CSSStyleSheet.prototype, 'insertRule').mockImplementation(() => { throw new Error('not supported') })
  try {
    el.style.setProperty('--keep', 'x', 'important')
    applyInlineAppearanceTokens(el, { '--change': 'y' })
    expect(el.style.getPropertyValue('--change')).toBe('y')
    expect(el.style.getPropertyPriority('--keep')).toBe('important')
  } finally { unavailable.mockRestore() }
})
