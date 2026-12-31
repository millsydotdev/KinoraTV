// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InputControllerSettings } from './InputControllerSettings'
import {
  loadInputConfig,
  reportInputActivity,
  resetInputConfig,
  setConnectedGamepadsSnapshot,
  setInputCaptureMode,
} from '../lib/inputManager'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('InputControllerSettings component', () => {
  let root: Root | null = null
  let container: HTMLDivElement

  beforeEach(() => {
    localStorage.clear()
    resetInputConfig()
    setInputCaptureMode(false)
    setConnectedGamepadsSnapshot([])
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount()
      })
      root = null
    }
    setInputCaptureMode(false)
    setConnectedGamepadsSnapshot([])
    document.body.replaceChildren()
  })

  it('renders honest empty controller state and updates live when a PS4 or Xbox controller connects', () => {
    act(() => {
      root!.render(<InputControllerSettings />)
    })

    expect(document.querySelector('[data-testid="input-empty-controllers"]')).not.toBeNull()
    expect(document.body.textContent).toContain('No game controllers detected yet')

    act(() => {
      setConnectedGamepadsSnapshot([
        {
          index: 0,
          id: 'Sony DualShock 4 Wireless Controller (054c:09cc)',
          profile: 'playstation',
          profileLabel: 'PlayStation Controller (PS4 / PS5)',
          mapping: 'standard',
          buttons: 18,
          axes: 4,
          connected: true,
        },
      ])
    })

    const list = document.querySelector('[data-testid="input-connected-list"]')
    expect(list).not.toBeNull()
    expect(list?.textContent).toContain('Sony DualShock 4 Wireless Controller')
    expect(list?.textContent).toContain('PlayStation Controller (PS4 / PS5)')
  })

  it('reports a throwing gamepad scan without retaining stale success or claiming no controllers', () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'getGamepads')
    const getGamepads = vi.fn()
      .mockReturnValueOnce([{ connected: true }])
      .mockImplementationOnce(() => { throw new DOMException('synthetic blocked scan', 'SecurityError') })
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: getGamepads })
    try {
      act(() => root!.render(<InputControllerSettings />))
      const scan = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Scan for Controllers'))!
      const status = document.querySelector<HTMLElement>('[data-testid="input-status-msg"]')!
      expect(status.textContent).toBe('')

      act(() => scan.click())
      expect(status.textContent).toContain('Detected 1 connected controller.')

      act(() => scan.click())
      expect(getGamepads).toHaveBeenCalledTimes(2)
      expect(status.getAttribute('role')).toBe('status')
      expect(status.getAttribute('aria-live')).toBe('polite')
      expect(status.textContent).toContain('Controller detection could not be checked.')
      expect(status.textContent).toContain('Keyboard controls and the live input tester remain available.')
      expect(status.textContent).not.toContain('Detected')
      expect(status.textContent).not.toContain('No controllers found')
      expect(document.querySelector('[data-testid="input-empty-controllers"]')).toBeNull()
      act(() => setConnectedGamepadsSnapshot([]))
      expect(status.textContent).toContain('No controllers found')
      expect(status.textContent).not.toContain('could not be checked')
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'getGamepads', descriptor)
      else Reflect.deleteProperty(navigator, 'getGamepads')
    }
  })

  it('keeps the unsupported API outcome distinct from a failed controller scan', () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'getGamepads')
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: undefined })
    try {
      act(() => root!.render(<InputControllerSettings />))
      const scan = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Scan for Controllers'))!
      const status = document.querySelector<HTMLElement>('[data-testid="input-status-msg"]')!
      act(() => scan.click())
      expect(status.textContent).toBe('Gamepad API is not available in this environment.')
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'getGamepads', descriptor)
      else Reflect.deleteProperty(navigator, 'getGamepads')
    }
  })

  it('updates live input tester when any remote or controller event is reported', () => {
    act(() => {
      root!.render(<InputControllerSettings />)
    })

    act(() => {
      reportInputActivity({
        action: 'seekForward',
        source: 'remote',
        profile: 'firestick',
        deviceLabel: 'Firestick Remote',
        rawInput: 'MediaFastForward',
      })
    })

    const tester = document.querySelector('[data-testid="input-live-tester"]')
    expect(tester?.textContent).toContain('Firestick Remote')
    expect(tester?.textContent).toContain('MediaFastForward')
    expect(tester?.textContent).toContain('seekForward')
  })

  it.each(['refused', 'ignored'] as const)('rejects a binding write that was %s without publishing it and allows a genuine retry', (mode) => {
    act(() => root!.render(<InputControllerSettings />))
    const changed = vi.fn()
    window.addEventListener('kinora:input-config-changed', changed)
    const bind = document.querySelector<HTMLButtonElement>('[data-testid="remap-bind-guide"]')!
    const status = document.querySelector('[data-testid="input-status-msg"]')!
    const key = () => {
      act(() => bind.click())
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true, cancelable: true })) })
    }
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      if (mode === 'refused') throw new DOMException('private storage diagnostic', 'QuotaExceededError')
    })
    try {
      key()
      expect(write).toHaveBeenCalledTimes(1)
      expect(changed).not.toHaveBeenCalled()
      expect(status.textContent).toContain('could not verify')
      expect(status.textContent).not.toMatch(/private storage|Bound key/)
      expect(document.querySelector('[data-testid="input-capture-banner"]')).toBeNull()
      expect(document.querySelector('[data-testid="remap-row-guide"]')?.textContent).not.toContain('Key: F8')
      write.mockRestore()
      key()
      expect(changed).toHaveBeenCalledTimes(1)
      expect(status.textContent).toContain('Bound key "F8"')
      expect(loadInputConfig().customKeyBindings.guide).toBe('F8')
    } finally {
      write.mockRestore()
      window.removeEventListener('kinora:input-config-changed', changed)
    }
  })

  it('resets both overrides in one write and preserves unrelated bindings', () => {
    const previous = loadInputConfig()
    localStorage.setItem('kinora.inputConfig.v1', JSON.stringify({
      ...previous, customKeyBindings: { guide: 'F7', search: 'F8' }, customGamepadBindings: { guide: 4, subtitles: 12 },
    }))
    act(() => root!.render(<InputControllerSettings />))
    const write = vi.spyOn(localStorage, 'setItem')
    try {
      const reset = document.querySelector<HTMLButtonElement>('[data-testid="remap-reset-guide"]')!
      expect(reset.getAttribute('aria-label')).toMatch(/^Reset .*Guide/i)
      act(() => reset.click())
      expect(write.mock.calls.filter(([k]) => k === 'kinora.inputConfig.v1')).toHaveLength(1)
      expect(loadInputConfig().customKeyBindings).toEqual({ search: 'F8' })
      expect(loadInputConfig().customGamepadBindings).toEqual({ subtitles: 12 })
      expect(document.activeElement).toBe(document.querySelector('[data-testid="remap-bind-guide"]'))
    } finally {
      write.mockRestore()
    }
  })

  it('does not overwrite an unreadable config during a partial edit', () => {
    const raw = '{"customKeyBindings":'
    localStorage.setItem('kinora.inputConfig.v1', raw)
    act(() => root!.render(<InputControllerSettings />))
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="remap-bind-guide"]')!.click())
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true })) })
    expect(localStorage.getItem('kinora.inputConfig.v1')).toBe(raw)
    expect(document.querySelector('[data-testid="input-status-msg"]')?.textContent).toContain('could not verify')
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="input-reset-all"]')!.click())
    expect(loadInputConfig().customKeyBindings).toEqual({})
    expect(JSON.parse(localStorage.getItem('kinora.inputConfig.v1')!).customKeyBindings).toEqual({})
  })

  it('captures custom keyboard/remote keys and gamepad buttons and resets cleanly', () => {
    act(() => {
      root!.render(<InputControllerSettings />)
    })

    const bindGuide = document.querySelector('[data-testid="remap-bind-guide"]') as HTMLButtonElement
    expect(bindGuide).not.toBeNull()

    // Bind F8 to guide
    act(() => {
      bindGuide.click()
    })
    expect(document.querySelector('[data-testid="input-capture-banner"]')).not.toBeNull()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true, cancelable: true }))
    })
    expect(loadInputConfig().customKeyBindings.guide).toBe('F8')

    // Bind gamepad button 11 (R3) to subtitles
    const bindSubs = document.querySelector('[data-testid="remap-bind-subtitles"]') as HTMLButtonElement
    act(() => {
      bindSubs.click()
    })
    act(() => {
      window.dispatchEvent(
        new CustomEvent('kinora:gamepad-raw-capture', {
          detail: { buttonIndex: 11, buttonName: 'R3', profile: 'playstation', gamepadIndex: 0, gamepadId: 'PS4' },
        }),
      )
    })
    expect(loadInputConfig().customGamepadBindings.subtitles).toBe(11)

    // Reset all restores defaults
    const resetAll = document.querySelector('[data-testid="input-reset-all"]') as HTMLButtonElement
    act(() => {
      resetAll.click()
    })
    expect(loadInputConfig().customKeyBindings.guide).toBeUndefined()
    expect(loadInputConfig().customGamepadBindings.subtitles).toBeUndefined()
  })
})
