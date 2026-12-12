// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { ThemeMode } from '../../lib/theme'
import { SettingsThemeChoices } from './SettingsThemeChoices'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

it('uses one tab stop and handles scoped arrows and Home/End without a global action', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const chosen = vi.fn()
  function Fixture() {
    const [selected, change] = useState<ThemeMode>('slate')
    return <SettingsThemeChoices selected={selected} onChoose={(next) => { chosen(next); change(next) }} />
  }
  try {
    await act(async () => root.render(<Fixture />))
    const radios = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
    expect(radios.map(radio => radio.tabIndex)).toEqual([-1, -1, -1, 0, -1, -1, -1])
    radios[3]!.focus()
    const press = async (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      await act(async () => { document.activeElement?.dispatchEvent(event) })
      expect(event.defaultPrevented).toBe(true)
    }
    await press('ArrowRight')
    expect(document.activeElement).toBe(radios[4])
    expect(radios[4]?.getAttribute('aria-checked')).toBe('true')
    await press('End')
    expect(document.activeElement).toBe(radios[6])
    expect(radios[6]?.tabIndex).toBe(0)
    await press('Home')
    expect(document.activeElement).toBe(radios[0])
    await press('ArrowUp')
    expect(document.activeElement).toBe(radios[6])
    expect(chosen.mock.calls.flat()).toEqual(['oled', 'system', 'dark', 'system'])
    const outside = document.body.appendChild(document.createElement('button'))
    outside.focus()
    const unscoped = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })
    outside.dispatchEvent(unscoped)
    expect(unscoped.defaultPrevented).toBe(false)
    outside.remove()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
