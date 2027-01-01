// @vitest-environment happy-dom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from './CommandPalette'
import { ProfileProvider } from '../../state/profiles'
import * as native from '../../lib/native'
import { StoreProvider } from '../../state/store'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  localStorage.clear()
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  container.remove()
})

describe('CommandPalette component', () => {
  it('does not render when open is false', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open={false} onClose={() => {}} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    expect(container.querySelector('.ds-command-dialog')).toBeNull()
  })

  it('renders navigation commands and quick actions when open is true', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open={true} onClose={() => {}} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    expect(container.querySelector('.ds-command-dialog')).toBeTruthy()
    expect(container.textContent).toContain('Go to Home')
    expect(container.textContent).toContain('Go to Live TV')
    expect(container.textContent).toContain('Toggle Full Screen')
  })

  it('filters commands, channels, and titles based on search input', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open={true} onClose={() => {}} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const input = container.querySelector<HTMLInputElement>('.ds-command-input')
    expect(input).toBeTruthy()

    await act(async () => {
      if (input) {
        input.value = 'Settings'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
    })

    expect(container.textContent).toContain('Go to Settings')
    expect(container.textContent).toContain('Settings: Playback')
  })

  it('exposes the arrow-highlighted command from the focused combobox', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open onClose={() => {}} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!
    const list = container.querySelector('[role="listbox"]')!
    expect(input.getAttribute('aria-controls')).toBe(list.id)
    const previous = input.getAttribute('aria-activedescendant')
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })

    expect(input.getAttribute('aria-activedescendant')).not.toBe(previous)
    expect(input.getAttribute('aria-activedescendant'))
      .toBe(list.querySelector('[role="option"][aria-selected="true"]')?.id)
  })

  it('closes when Escape key is pressed', async () => {
    const onClose = vi.fn()

    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open={true} onClose={onClose} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    await act(async () => {
      const input = container.querySelector<HTMLInputElement>('.ds-command-input')
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps Tab focus in the dialog and gives its search input a name', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open={true} onClose={() => {}} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const input = container.querySelector<HTMLInputElement>('.ds-command-input')
    expect(input?.getAttribute('aria-label')).toBe('Search commands')

    await act(async () => {
      input?.focus()
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      input?.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(input)
    })
  })

  it('executes selected command and saves it to recent history on Enter', async () => {
    const onClose = vi.fn()

    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialPlaylists={[]}>
            <CommandPalette open={true} onClose={onClose} />
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const dialog = container.querySelector('.ds-command-dialog')
    expect(dialog).toBeTruthy()

    await act(async () => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    expect(onClose).toHaveBeenCalledTimes(1)
    const stored = localStorage.getItem('kinora.recent_commands.v1')
    expect(stored).toBeTruthy()
  })
})

it('keeps a refused household switch visible without recording a false recent command', async () => {
  const profiles = ['default', 'child'].map(id => ({ id, name: id, isKids: id === 'child', createdAt: 1, avatarColor: '#e50914', avatarIcon: 'user' }))
  localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles))
  localStorage.setItem('kinora.active_profile.v1', 'default')
  const close = vi.fn()
  try {
    await act(async () => root.render(<MemoryRouter><ProfileProvider><StoreProvider>
      <CommandPalette open onClose={close} />
    </StoreProvider></ProfileProvider></MemoryRouter>))
    vi.spyOn(native, 'isTauri').mockReturnValue(true)
    const bind = vi.spyOn(native, 'bindRemoteMediaOwner').mockResolvedValue(null)
    const select = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent?.includes('Switch Profile: child'))!.click()
    await act(async () => select())
    expect(close).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/catalogue/i)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
    expect(localStorage.getItem('kinora.recent_commands.v1')).toBeNull()
    let finish!: (receipt: number) => void
    bind.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await act(async () => select())
    expect(container.querySelector('[role="status"]')?.textContent).toMatch(/switching/i)
    await act(async () => {
      container.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      finish(0)
    })
    expect(close).toHaveBeenCalledOnce()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
    expect(localStorage.getItem('kinora.recent_commands.v1')).toBeNull()
    close.mockClear()
    bind.mockResolvedValueOnce(0)
    await act(async () => select())
    expect(close).toHaveBeenCalledOnce()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('child')
    expect(JSON.parse(localStorage.getItem('kinora.recent_commands.v1')!)).toEqual(['prof-child'])
  } finally { vi.restoreAllMocks() }
})
