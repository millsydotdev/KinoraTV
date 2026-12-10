// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { expect, it } from 'vitest'
import { ToastProvider } from '../components/Toast'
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
