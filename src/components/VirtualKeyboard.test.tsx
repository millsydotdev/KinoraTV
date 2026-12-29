// @vitest-environment happy-dom
// Unit tests for VirtualKeyboard on-screen remote navigation input.
// Adheres strictly to typography standards: zero em-dashes.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedProfileRegistryFixture, clearProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { VirtualKeyboard } from './VirtualKeyboard'
import { ProfileProvider, useProfiles } from '../state/profiles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('VirtualKeyboard component', () => {
  let root: Root | null = null
  let container: HTMLDivElement
  let originalClipboard: PropertyDescriptor | undefined

  beforeEach(() => {
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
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
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
    document.body.replaceChildren()
  })

  it('renders nothing when closed', () => {
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={false}
          value=""
          onChange={vi.fn()}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    expect(document.querySelector('.virtual-kb-backdrop')).toBeNull()
  })

  it('renders title, placeholder, and character keys when open', () => {
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value=""
          title="Remote Search Keyboard"
          placeholder="Type here..."
          onChange={vi.fn()}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const backdrop = document.querySelector('.virtual-kb-backdrop')
    expect(backdrop).not.toBeNull()
    expect(backdrop?.textContent).toContain('Remote Search Keyboard')
    expect(backdrop?.textContent).toContain('Type here...')

    // Check that keys are rendered
    const keys = document.querySelectorAll('.virtual-kb-key')
    expect(keys.length).toBeGreaterThan(30)
  })

  it('reports when paste access is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    await act(async () => {
      root!.render(<VirtualKeyboard open value="" onChange={vi.fn()} onSubmit={vi.fn()} onClose={vi.fn()} />)
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')?.click()
    })
    expect(container.textContent).toContain('Clipboard access unavailable')
  })

  it('reports clipboard permission rejection without changing the text', async () => {
    const onChange = vi.fn()
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: vi.fn().mockRejectedValue(new Error('Permission denied')) },
      configurable: true,
    })
    await act(async () => {
      root!.render(<VirtualKeyboard open value="typed" onChange={onChange} onSubmit={vi.fn()} onClose={vi.fn()} />)
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')?.click()
    })

    expect(container.querySelector('[role="status"]')?.textContent).toBe('Clipboard access unavailable')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('retires a pending clipboard read on edits and reopen, reports empty and admits only one retry', async () => {
    const onChange = vi.fn()
    const onClose = vi.fn()
    const held: Array<(value: string) => void> = []
    const readText = vi.fn(() => new Promise<string>(resolve => { held.push(resolve) }))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } })
    const render = (value: string, open = true) => act(async () => {
      root!.render(<VirtualKeyboard open={open} value={value} onChange={onChange} onSubmit={vi.fn()} onClose={onClose} />)
    })
    const button = () => container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')!
    const begin = () => act(async () => button().click())
    const status = () => container.querySelector('[role="status"]')?.textContent

    await render('draft')
    await begin()
    await begin()
    expect(readText).toHaveBeenCalledOnce()
    expect(button().getAttribute('aria-busy')).toBe('true')
    expect(status()).toBe('Checking clipboard…')
    await render('new draft')
    await act(async () => held[0]!(' should not overwrite'))
    expect(onChange).not.toHaveBeenCalled()
    expect(status()).toBe('')

    await begin()
    await render('new draft', false)
    await render('replacement draft')
    await act(async () => held[1]!(' should not reopen'))
    expect(onChange).not.toHaveBeenCalled()
    expect(status()).toBe('')

    await begin()
    await act(async () => held[2]!(''))
    expect(status()).toBe('Clipboard is empty')
    expect(onChange).not.toHaveBeenCalled()

    await begin()
    await act(async () => held[3]!(' approved'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('replacement draft approved')
    expect(status()).toBe('Pasted from clipboard')
    expect(button().getAttribute('aria-busy')).toBe('false')
  })

  it.each(['switch', 'same-turn ABA', 'lost registry'])('retires pending paste after %s with unchanged draft', async (scenario) => {
    seedProfileRegistryFixture('guest')
    let profiles!: ReturnType<typeof useProfiles>
    function Probe() { profiles = useProfiles(); return null }
    const held: Array<(value: string) => void> = []
    const readText = vi.fn(() => new Promise<string>(resolve => { held.push(resolve) }))
    const onChange = vi.fn()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } })
    const paste = () => container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')!.click()
    try {
      await act(async () => root!.render(
        <ProfileProvider><Probe /><VirtualKeyboard open value="draft" onChange={onChange} onSubmit={vi.fn()} onClose={vi.fn()} /></ProfileProvider>
      ))
      const initial = profiles.getProfileOwnershipSnapshot()!
      expect(initial.profileId).toBe('default')
      await act(async () => paste())
      expect(readText).toHaveBeenCalledOnce()
      if (scenario === 'lost registry') {
        localStorage.removeItem('kinora.active_profile.v1')
        await act(async () => held[0]!(' stale'))
        expect(onChange).not.toHaveBeenCalled()
        expect(container.textContent).not.toContain('Pasted from clipboard')
        return
      }
      await act(async () => {
        profiles.switchProfile('guest')
        expect(profiles.getProfileOwnershipSnapshot()?.profileId).toBe('guest')
        if (scenario === 'same-turn ABA') profiles.switchProfile('default')
      })
      expect(profiles.activeProfile.id).toBe(scenario === 'switch' ? 'guest' : 'default')
      expect(profiles.getProfileOwnershipSnapshot()!.epoch).toBeGreaterThan(initial.epoch)
      expect(container.querySelector('[role="status"]')?.textContent).toBe('')
      await act(async () => paste())
      expect(readText).toHaveBeenCalledTimes(2)
      await act(async () => held[0]!(' stale'))
      expect(onChange).not.toHaveBeenCalled()
      expect(container.querySelector('[role="status"]')?.textContent).toBe('Checking clipboard…')
      await act(async () => held[1]!(' fresh'))
      expect(onChange).toHaveBeenCalledExactlyOnceWith('draft fresh')
      expect(container.querySelector('[role="status"]')?.textContent).toBe('Pasted from clipboard')
    } finally {
      clearProfileRegistryFixture()
    }
  })

  it('retires a pending clipboard read when the keyboard closes and reopens', async () => {
    const held: Array<(value: string) => void> = []
    const readText = vi.fn(() => new Promise<string>(resolve => { held.push(resolve) }))
    const onChange = vi.fn()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } })
    const render = (open: boolean) => act(async () => root!.render(<VirtualKeyboard open={open} value="draft" onChange={onChange} onSubmit={vi.fn()} onClose={vi.fn()} />))
    await render(true)
    await act(async () => container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')!.click())
    await render(false)
    await render(true)
    await act(async () => held[0]!(' stale text'))
    expect(onChange).not.toHaveBeenCalled()
    expect(container.querySelector('[role="status"]')?.textContent).toBe('')
  })

  it('admits only one overlapping clipboard read', async () => {
    const held: Array<(value: string) => void> = []
    const readText = vi.fn(() => new Promise<string>(resolve => { held.push(resolve) }))
    const onChange = vi.fn()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } })
    await act(async () => root!.render(<VirtualKeyboard open value="draft" onChange={onChange} onSubmit={vi.fn()} onClose={vi.fn()} />))
    const paste = container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')!
    await act(async () => { paste.click(); paste.click() })
    expect(readText).toHaveBeenCalledOnce()
    await act(async () => held[0]!(' pasted'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('draft pasted')
  })

  it('ignores a clipboard result after the keyboard unmounts', async () => {
    const held: Array<(value: string) => void> = []
    const readText = vi.fn(() => new Promise<string>(resolve => { held.push(resolve) }))
    const onChange = vi.fn()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } })
    await act(async () => root!.render(<VirtualKeyboard open value="draft" onChange={onChange} onSubmit={vi.fn()} onClose={vi.fn()} />))
    await act(async () => container.querySelector<HTMLButtonElement>('.virtual-kb-btn-paste')!.click())
    await act(async () => root!.render(null))
    await act(async () => held[0]!(' stale text'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('appends characters on key click', () => {
    const onChange = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value="kin"
          onChange={onChange}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const oKey = Array.from(document.querySelectorAll('.virtual-kb-key')).find(
      (el) => el.textContent?.trim() === 'o',
    ) as HTMLButtonElement | undefined
    expect(oKey).toBeDefined()

    act(() => {
      oKey!.click()
    })

    expect(onChange).toHaveBeenCalledWith('kino')
  })

  it('appends URL shortcut macros on shortcut button click', () => {
    const onChange = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value=""
          urlMode={true}
          onChange={onChange}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const httpsBtn = Array.from(
      document.querySelectorAll('.virtual-kb-shortcut-btn'),
    ).find((el) => el.textContent?.trim() === 'https://') as HTMLButtonElement | undefined
    expect(httpsBtn).toBeDefined()

    act(() => {
      httpsBtn!.click()
    })

    expect(onChange).toHaveBeenCalledWith('https://')
  })

  it('handles backspace delete action', () => {
    const onChange = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value="hello!"
          onChange={onChange}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const delBtn = document.querySelector('.virtual-kb-key-danger') as HTMLButtonElement | null
    expect(delBtn).not.toBeNull()

    act(() => {
      delBtn!.click()
    })

    expect(onChange).toHaveBeenCalledWith('hello')
  })

  it('clears text when Clear All is clicked', () => {
    const onChange = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value="some long text to clear"
          onChange={onChange}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const clearBtn = document.querySelector('.virtual-kb-btn-clear') as HTMLButtonElement | null
    expect(clearBtn).not.toBeNull()

    act(() => {
      clearBtn!.click()
    })

    expect(onChange).toHaveBeenCalledWith('')
  })

  it('toggles uppercase letters when Shift is active', () => {
    const onChange = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value=""
          onChange={onChange}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const shiftBtn = Array.from(document.querySelectorAll('.virtual-kb-key-wide')).find(
      (el) => el.textContent?.trim() === 'shift',
    ) as HTMLButtonElement | undefined
    expect(shiftBtn).toBeDefined()

    act(() => {
      shiftBtn!.click()
    })

    expect(shiftBtn?.textContent?.trim()).toBe('CAPS')

    // Find key 'A'
    const aKey = Array.from(document.querySelectorAll('.virtual-kb-key')).find(
      (el) => el.textContent?.trim() === 'A',
    ) as HTMLButtonElement | undefined
    expect(aKey).toBeDefined()

    act(() => {
      aKey!.click()
    })

    expect(onChange).toHaveBeenCalledWith('A')
  })

  it('triggers onSubmit when Submit button is clicked', () => {
    const onSubmit = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value="ready text"
          onChange={vi.fn()}
          onSubmit={onSubmit}
          onClose={vi.fn()}
        />,
      )
    })

    const submitBtn = document.querySelector('.virtual-kb-btn-submit') as HTMLButtonElement | null
    expect(submitBtn).not.toBeNull()

    act(() => {
      submitBtn!.click()
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('dismisses when Escape key is pressed', () => {
    const onClose = vi.fn()
    act(() => {
      root!.render(
        <VirtualKeyboard
          open={true}
          value=""
          onChange={vi.fn()}
          onSubmit={vi.fn()}
          onClose={onClose}
        />,
      )
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
