// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { expect, it } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { createSource } from '../state/playlists'
import { StoreProvider } from '../state/store'
import { Search } from './Search'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function CurrentRoute() {
  return <output>{useLocation().pathname}</output>
}

it('lets keyboard focus enter quick suggestions, leave with Escape, and select a suggestion', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/search?q=action']}>
          <StoreProvider><ToastProvider><Search /><CurrentRoute /></ToastProvider></StoreProvider>
        </MemoryRouter>,
      )
    })
    const input = host.querySelector<HTMLInputElement>('input[type=search]')!
    await act(async () => input.focus())
    const popup = () => host.querySelector('[role=group][aria-label="Quick suggestions"]')
    const firstSuggestion = () => popup()?.querySelector<HTMLButtonElement>('button')
    const toolbar = host.querySelector('[aria-label="Open on-screen keyboard"]')!
    expect(firstSuggestion()?.textContent).toContain('Action')
    expect(firstSuggestion()?.compareDocumentPosition(toolbar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    await act(async () => firstSuggestion()?.focus())
    expect(document.activeElement).toBe(firstSuggestion())
    expect(popup()).not.toBeNull()

    await act(async () => {
      firstSuggestion()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('action')
    expect(popup()).toBeNull()

    const onScreenKeyboard = host.querySelector<HTMLButtonElement>('[aria-label="Open on-screen keyboard"]')!
    await act(async () => onScreenKeyboard.focus())
    await act(async () => input.focus())
    await act(async () => firstSuggestion()?.click())
    expect(host.querySelector('output')?.textContent).toBe('/genres/action')
    expect(popup()).toBeNull()
  } finally {
    await act(async () => { root.unmount() })
    host.remove()
    localStorage.clear()
  }
})


it('applies HD live TV eligibility to both channel rows and quick suggestions without guessing unknown quality', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const labels = ['Signal Unspecified', 'Signal Standard SD', 'Signal Clear HD']
  const source = createSource('pl-search-hd', { name: 'Fixture TV', origin: 'file', url: null, label: 'Fixture' }, {
    channels: labels.map((name, index) => ({
      key: String(index), name, tvgId: null, group: 'Fixture TV', logo: null, language: null, country: null,
      chno: index + 1, streamUrl: 'https://fixture.invalid/unused', streamDisplay: 'https://fixture.invalid/…',
    })),
    skipped: 0, duplicates: 0, warnings: [], host: 'fixture.invalid',
  }, 1)
  try {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/search?q=Signal']}>
        <StoreProvider initialPlaylists={[source]}><ToastProvider><Search /></ToastProvider></StoreProvider>
      </MemoryRouter>)
    })
    const input = host.querySelector<HTMLInputElement>('input[type=search]')!
    const quick = () => host.querySelector('[role=group][aria-label="Quick suggestions"]')?.textContent
    const channels = () => host.querySelector('.results-channels')?.textContent
    expect(channels()).toContain('Signal Unspecified')
    expect(channels()).toContain('Signal Standard')
    expect(channels()).toContain('Signal Clear')
    await act(async () => input.focus())
    expect(quick()).toContain('Signal Unspecified')
    expect(quick()).toContain('Signal Standard')
    const hd = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'HD live TV only')!
    await act(async () => {
      hd.focus()
      hd.click()
      input.focus()
    })
    expect(hd.getAttribute('aria-pressed')).toBe('true')
    for (const text of [quick(), channels()]) {
      expect(text).toContain('Signal Clear')
      expect(text).not.toContain('Signal Unspecified')
      expect(text).not.toContain('Signal Standard')
    }
  } finally {
    await act(async () => { root.unmount() })
    host.remove()
    localStorage.clear()
  }
})
