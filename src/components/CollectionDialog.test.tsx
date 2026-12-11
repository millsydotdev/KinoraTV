// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { StoreProvider } from '../state/store'
import { CollectionDialog } from './CollectionDialog'
import { ToastProvider } from './Toast'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('keeps a collection draft on failure and publishes it only after an exact retry saves', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const key = 'kinora.library.v2'
  const prior = {
    favourites: [], watchlist: ['movie:sintel'], watched: [], history: [], reminders: [], progress: {}, recentSearches: [],
    collections: [{ id: 'prior', name: 'Existing collection', description: '', items: ['movie:elephants-dream'], createdAt: 1 }],
  }
  localStorage.setItem(key, JSON.stringify(prior))
  const siblingKey = 'kinora.library.v2.sibling'
  localStorage.setItem(siblingKey, JSON.stringify({ ...prior, watchlist: [] }))
  const sibling = localStorage.getItem(siblingKey)
  const write = Storage.prototype.setItem.bind(localStorage)
  let deny = true
  const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((target, value) => {
    if (deny && target === key && value.includes('Fixture collection')) throw new Error('Quota fixture')
    write(target, value)
  })
  try {
    await act(async () => root.render(<MemoryRouter>
      <StoreProvider><ToastProvider>
        <CollectionDialog open onClose={() => {}} itemRef="movie:sintel" itemTitle="Sintel" />
      </ToastProvider></StoreProvider>
    </MemoryRouter>))
    const form = host.querySelector<HTMLFormElement>('.new-collection')!
    const input = form.querySelector<HTMLInputElement>('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Fixture collection')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submit = () => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await submit()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not save this collection. Check storage and try again.')
    expect(input.value).toBe('Fixture collection')
    expect(host.querySelector('.collection-picks')?.textContent).not.toContain('Fixture collection')
    expect(host.textContent).not.toContain('Created “Fixture collection”')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(prior)

    deny = false
    await act(async () => {
      for (let i = 0; i < 2; i += 1) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.querySelector('.collection-picks')?.textContent).toContain('Fixture collection')
    expect(host.textContent).toContain('Created “Fixture collection”')
    expect(input.value).toBe('')
    const saved = JSON.parse(localStorage.getItem(key)!)
    expect(saved.watchlist).toEqual(prior.watchlist)
    expect(saved.collections).toEqual([
      prior.collections[0],
      expect.objectContaining({ name: 'Fixture collection', items: ['movie:sintel'] }),
    ])
    expect(localStorage.getItem(siblingKey)).toBe(sibling)
  } finally {
    await act(async () => root.unmount())
    spy.mockRestore()
    host.remove()
    localStorage.clear()
  }
})
