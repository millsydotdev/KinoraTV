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
