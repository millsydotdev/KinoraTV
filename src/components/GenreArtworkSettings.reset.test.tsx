// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { GenreArtworkSettings } from './GenreArtworkSettings'
import { ToastProvider } from './Toast'
import { initialGenreCustomizations } from '../state/genreCustomizations'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('keeps the genre reset draft and avoids a false success until defaults actually save', () => {
  const key = 'kinora.genreCustomizations.v1'
  const change = 'kinora:genre-customizations-changed'
  const before = JSON.stringify({
    ...initialGenreCustomizations,
    customNames: { action: 'Fixture custom action' },
    customAliases: { action: ['authored variation'] },
    lastRefreshedAt: 123456,
  })
  const original = localStorage.getItem(key)
  const nativeWrite = Storage.prototype.setItem
  nativeWrite.call(localStorage, key, before)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const changed = vi.fn()
  window.addEventListener(change, changed)
  const button = (scope: ParentNode, name: string) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.trim() === name)
  let rejected = true
  let attempts = 0
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
    if (k === key && Object.keys(JSON.parse(v).customNames).length === 0) {
      attempts++
      if (rejected) throw new DOMException('Authored storage denial', 'QuotaExceededError')
    }
    nativeWrite.call(this, k, v)
  })
  try {
    act(() => root.render(<MemoryRouter><ToastProvider><GenreArtworkSettings /></ToastProvider></MemoryRouter>))
    expect(host.textContent).toContain('Fixture custom action')
    expect(host.querySelector('a[href="/sources"]')?.textContent).toBe('Sources')
    expect(button(host, 'Refresh')).toBeUndefined()
    // Scope the real list through its existing user search, retaining the action
    // row before/after reset rather than reconciling every unrelated taxonomy row.
    const filter = host.querySelector<HTMLInputElement>('input[aria-label="Filter genre list"]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(filter, 'action')
      filter.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.textContent).toContain('Fixture custom action')
    act(() => { button(host, 'Reset')!.click() })
    const dialog = host.querySelector<HTMLDialogElement>('dialog[open]')!
    expect(dialog).not.toBeNull()
    act(() => { button(dialog, 'Reset to Defaults')!.click() })
    expect(attempts).toBe(1)
    expect(localStorage.getItem(key)).toBe(before)
    expect(changed).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('current customisations were kept')
    expect(host.textContent).toContain('Fixture custom action')
    expect(document.body.textContent).not.toContain('All genre customisations have been reset to factory defaults')
    rejected = false
    act(() => { button(dialog, 'Reset to Defaults')!.click() })
    expect(attempts).toBe(2)
    expect(dialog.open).toBe(false)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ detail: initialGenreCustomizations }))
    expect(localStorage.getItem(key)).toBe(JSON.stringify(initialGenreCustomizations))
    expect(host.textContent).not.toContain('Fixture custom action')
    expect(host.querySelector('.genre-settings-card-title')?.textContent).toBe('Action')
  } finally {
    window.removeEventListener(change, changed)
    write.mockRestore()
    act(() => root.unmount())
    host.remove()
    if (original === null) localStorage.removeItem(key)
    else nativeWrite.call(localStorage, key, original)
  }
})
