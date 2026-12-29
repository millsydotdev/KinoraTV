// @vitest-environment happy-dom
// Unit tests for NumericZapHUD: direct numeric keypad channel tuning.
// Adheres strictly to typography standards: zero em-dashes.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NumericZapHUD } from './NumericZapHUD'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { loadInputConfig, resolveKeyboardAction, saveInputConfig } from '../lib/inputManager'
import type { Channel } from '../data/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mockChannels: Channel[] = [
  {
    id: 'ch-1',
    number: 1,
    name: 'BBC One HD',
    cleanName: 'BBC One',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: 'https://example.com/bbcone.png',
    mark: { tone: '#1e3a8a', text: 'BBC' },
    streamUrl: 'https://example.com/live/1.m3u8',
    hd: true,
    sourceId: null,
    tvgId: null,
    badges: [{ kind: 'quality', label: 'HD' }],
  },
  {
    id: 'ch-101',
    number: 101,
    name: 'Sky Sports Main Event 4K',
    cleanName: 'Sky Sports Main Event',
    group: 'Sports',
    categories: ['Sports'],
    logoUrl: null,
    mark: { tone: '#065f46', text: 'SKY' },
    streamUrl: 'https://example.com/live/101.m3u8',
    hd: true,
    sourceId: null,
    tvgId: null,
    badges: [{ kind: 'quality', label: '4K' }],
  },
]

describe('NumericZapHUD component', () => {
  let root: Root | null = null
  let container: HTMLDivElement

  beforeEach(() => {
    vi.useFakeTimers()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    if (root) {
      act(() => {
        root!.unmount()
      })
      root = null
    }
    document.body.replaceChildren()
  })

  it('does not tune duplicate numbers or revive a pending entry after a lineup change', () => {
    const onTune = vi.fn()
    const duplicate = { ...mockChannels[0]!, id: 'other-source', sourceId: 'other' }
    const render = (channels: typeof mockChannels) => act(() => {
      root!.render(<NumericZapHUD channels={channels} onTune={onTune} />)
    })
    const key = () => act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    })
    render([mockChannels[0]!, duplicate])
    key()
    act(() => vi.advanceTimersByTime(1400))
    expect(onTune).not.toHaveBeenCalled()
    render([mockChannels[0]!])
    key()
    render([duplicate])
    render([mockChannels[0]!])
    act(() => vi.advanceTimersByTime(1400))
    expect(onTune).not.toHaveBeenCalled()
  })

  it.each(['enter before commit', 'timer after commit'])('drops pending digits across same-turn profile ABA (%s)', mode => {
    const onTune = vi.fn()
    let profiles!: ReturnType<typeof useProfiles>
    function Probe() { profiles = useProfiles(); return <NumericZapHUD channels={mockChannels} onTune={onTune} /> }
    const key = (key: string) => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) }
    seedProfileRegistryFixture('guest')
    try {
      act(() => { root!.render(<ProfileProvider><Probe /></ProfileProvider>) })
      act(() => key('1'))
      expect(container.querySelector('.numeric-zap-hud')).not.toBeNull()
      act(() => {
        profiles.switchProfile('guest')
        expect(profiles.getProfileOwnershipSnapshot()?.profileId).toBe('guest')
        profiles.switchProfile('default')
        expect(profiles.getProfileOwnershipSnapshot()?.profileId).toBe('default')
        if (mode === 'enter before commit') key('Enter')
      })
      act(() => vi.advanceTimersByTime(1400))
      expect(onTune).not.toHaveBeenCalled()
      expect(container.querySelector('.numeric-zap-hud')).toBeNull()
      act(() => key('1'))
      act(() => key('Enter'))
      expect(onTune).toHaveBeenCalledExactlyOnceWith(mockChannels[0])
    } finally { clearProfileRegistryFixture() }
  })

  it('remains inactive and unrendered until numeric keys are pressed', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
  })

  it('buffers digits and renders matched channel details', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    })

    const hud = document.querySelector('.numeric-zap-hud')
    expect(hud).not.toBeNull()
    expect(hud?.textContent).toContain('1')
    expect(hud?.textContent).toContain('BBC One')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    })

    expect(hud?.textContent).toContain('101')
    expect(hud?.textContent).toContain('Sky Sports Main Event')
    expect(hud?.textContent).toContain('4K')
  })

  it('immediately tunes and dismisses when Enter is pressed', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    expect(onTune).toHaveBeenCalledTimes(1)
    expect(onTune).toHaveBeenCalledWith(mockChannels[0])
    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
  })

  it('cancels and clears when Escape is pressed', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    })
    expect(document.querySelector('.numeric-zap-hud')).not.toBeNull()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
    expect(onTune).not.toHaveBeenCalled()
  })

  it('removes digits on Backspace and dismisses when empty', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }))
    })
    expect(document.querySelector('.numeric-zap-digits')?.textContent).toBe('10')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }))
    })
    expect(document.querySelector('.numeric-zap-digits')?.textContent).toBe('1')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }))
    })
    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
  })

  it('automatically tunes after countdown expires', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    })

    expect(onTune).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1400)
    })

    expect(onTune).toHaveBeenCalledWith(mockChannels[1])
    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
  })

  it('does not build or resume a zap while a foreground drawer owns keyboard focus', () => {
    const onTune = vi.fn()
    const action = document.createElement('button')
    action.textContent = 'Back to Controls'
    document.body.appendChild(action)
    act(() => root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune}
      foregroundOwnsInput={target => target === action} />))
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('.numeric-zap-hud')).not.toBeNull()
    const foregroundDigit = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true })
    act(() => {
      action.focus()
      action.dispatchEvent(foregroundDigit)
      // Leaving before expiry must not resurrect the original pending tune.
      action.blur()
      vi.advanceTimersByTime(1500)
    })
    expect(foregroundDigit.defaultPrevented).toBe(false)
    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
    expect(onTune).not.toHaveBeenCalled()
  })

  it('cancels a pending tune on actual text focus but yields the text digit to the field', () => {
    const onTune = vi.fn()
    const editor = document.createElement('input')
    editor.type = 'search'
    document.body.appendChild(editor)
    act(() => root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />))
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }))
    })
    const editorDigit = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true })
    act(() => {
      editor.focus()
      editor.dispatchEvent(editorDigit)
      vi.advanceTimersByTime(1500)
    })
    expect(editorDigit.defaultPrevented).toBe(false)
    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
    expect(onTune).not.toHaveBeenCalled()
  })

  it('consumes Escape before the route can leave while the numeric entry is pending', () => {
    const onTune = vi.fn()
    act(() => root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />))
    const routeBack = vi.fn()
    const onRouteKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) routeBack()
    }
    window.addEventListener('keydown', onRouteKey)
    try {
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }))
        container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        vi.advanceTimersByTime(1500)
      })
      expect(routeBack).not.toHaveBeenCalled()
      expect(onTune).not.toHaveBeenCalled()
      expect(document.querySelector('.numeric-zap-hud')).toBeNull()
    } finally {
      window.removeEventListener('keydown', onRouteKey)
    }
  })

  it('yields a digit assigned to an explicit native keyboard binding', () => {
    const previous = loadInputConfig()
    const onTune = vi.fn()
    saveInputConfig({ ...previous, customKeyBindings: { channelDown: 'Digit1' } })
    try {
      act(() => root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />))
      const digit = new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true, cancelable: true })
      act(() => {
        container.dispatchEvent(digit)
        vi.advanceTimersByTime(1500)
      })
      expect(digit.defaultPrevented).toBe(false)
      expect(resolveKeyboardAction(digit, loadInputConfig(), { onWatchRoute: true })?.action).toBe('channelDown')
      expect(document.querySelector('.numeric-zap-hud')).toBeNull()
      expect(onTune).not.toHaveBeenCalled()
    } finally {
      saveInputConfig(previous)
    }
  })

  it('ignores typing inside an input field', () => {
    const onTune = vi.fn()
    act(() => {
      root!.render(<NumericZapHUD channels={mockChannels} onTune={onTune} />)
    })

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    })

    expect(document.querySelector('.numeric-zap-hud')).toBeNull()
    input.remove()
  })
})
