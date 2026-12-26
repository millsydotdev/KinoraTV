// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { StoreProvider } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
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

it('keeps a mounted closed collection owner hook-safe through native close and reopen', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const libraryStorageSlot = 'kinora.library.v2'
  const prior = { favourites: [], watchlist: ['movie:sintel'], watched: [], history: [], reminders: [], progress: {}, recentSearches: [],
    collections: [{ id: 'prior', name: 'Existing collection', description: '', items: ['movie:elephants-dream'], createdAt: 1 }] }
  localStorage.setItem(libraryStorageSlot, JSON.stringify(prior))
  const logClose = vi.fn()
  const Fixture = () => {
    const [open, setOpen] = useState(false)
    return <>
      <button type="button" onClick={() => setOpen(true)}>Choose collection</button>
      <CollectionDialog open={open} onClose={() => { logClose(); setOpen(false) }} itemRef="movie:sintel" itemTitle="Sintel" />
    </>
  }
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog')!
  const open = () => act(async () => host.querySelector<HTMLButtonElement>('button')!.click())
  const field = () => dialog().querySelector<HTMLInputElement>('.new-collection input')!
  const submit = () => act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  const done = () => act(async () => Array.from(dialog().querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Done')!.click())
  const type = (name: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), name)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
  try {
    await act(async () => root.render(<MemoryRouter><StoreProvider><ToastProvider><Fixture /></ToastProvider></StoreProvider></MemoryRouter>))
    const native = dialog()
    expect(native).not.toBeNull()
    expect(native.open).toBe(false)
    expect(native.querySelector('.new-collection')).toBeNull()
    await open()
    expect(dialog()).toBe(native)
    expect(native.open).toBe(true)
    expect(native.querySelector('h2')?.textContent).toBe('Add to a collection')
    await type('Existing collection')
    await submit()
    expect(native.querySelector('[role="alert"]')?.textContent).toBe('You already have a collection with that name.')
    const before = localStorage.getItem(libraryStorageSlot)
    await done()
    expect(logClose).toHaveBeenCalledTimes(1)
    expect(native.open).toBe(false)
    expect(native.querySelector('.new-collection')).toBeNull()
    expect(localStorage.getItem(libraryStorageSlot)).toBe(before)
    await open()
    expect(dialog()).toBe(native)
    expect(native.open).toBe(true)
    // This parent stays mounted, so closing is not a destructive reset of
    // an uncommitted draft. Successful creation still clears it as before.
    expect(field().value).toBe('Existing collection')
    expect(native.querySelector('[role="alert"]')?.textContent).toBe('You already have a collection with that name.')
    await type('Reopened collection')
    await submit()
    expect(field().value).toBe('')
    expect(native.querySelector('[role="alert"]')).toBeNull()
    expect(JSON.parse(localStorage.getItem(libraryStorageSlot)!).collections).toEqual([
      prior.collections[0], expect.objectContaining({ name: 'Reopened collection', items: ['movie:sintel'] }),
    ])
    await act(async () => native.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click())
    expect(logClose).toHaveBeenCalledTimes(2)
    expect(native.open).toBe(false)
    await open()
    expect(native.open).toBe(true)
    expect(field().value).toBe('')
    expect(native.querySelector('[role="alert"]')).toBeNull()
    expect(native.querySelector('.collection-picks')?.textContent).toContain('Reopened collection')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
  }
})

it('retires a closed draft on exact title or profile replacement without changing the native dialog or saved libraries', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const primarySlot = 'kinora.library.v2'
  const siblingSlot = 'kinora.library.v2.sibling'
  const collection = (name: string) => ({ favourites: [], watchlist: [], progress: {}, watched: [], history: [],
    collections: [{ id: name, name, description: '', items: ['movie:existing'], createdAt: 1 }], reminders: [], recentSearches: [] })
  localStorage.setItem('kinora.profiles.v1', JSON.stringify([
    { id: 'default', name: 'Primary', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
    { id: 'sibling', name: 'Sibling', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 2 },
  ]))
  localStorage.setItem('kinora.active_profile.v1', 'default')
  localStorage.setItem(primarySlot, JSON.stringify(collection('Primary duplicate')))
  localStorage.setItem(siblingSlot, JSON.stringify(collection('Sibling duplicate')))
  const Fixture = () => {
    const [open, setOpen] = useState(false)
    const [title, setTitle] = useState('A')
    const { switchProfile } = useProfiles()
    return <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      <button type="button" onClick={() => setTitle('B')}>Title B</button>
      <button type="button" onClick={() => switchProfile('sibling')}>Sibling profile</button>
      <button type="button" onClick={() => switchProfile('default')}>Primary profile</button>
      <CollectionDialog open={open} onClose={() => setOpen(false)} itemRef={'movie:' + title} itemTitle={title} />
    </>
  }
  const click = (label: string) => act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === label)!.click())
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog')!
  const field = () => dialog().querySelector<HTMLInputElement>('.new-collection input')!
  const submit = () => act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  const draft = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
  try {
    await act(async () => root.render(<MemoryRouter><ProfileProvider><StoreProvider><ToastProvider><Fixture /></ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>))
    const native = dialog()
    const primaryBefore = localStorage.getItem(primarySlot)
    const siblingBefore = localStorage.getItem(siblingSlot)
    await click('Open')
    await draft('Primary duplicate')
    await submit()
    expect(native.querySelector('[role="alert"]')?.textContent).toContain('already have')
    await click('Done')
    expect(native.open).toBe(false)
    await click('Title B')
    await click('Open')
    expect(dialog()).toBe(native)
    expect(native.open).toBe(true)
    expect(native.textContent).toContain('Choose where B belongs')
    expect(field().value).toBe('')
    expect(native.querySelector('[role="alert"]')).toBeNull()
    await draft('Primary duplicate')
    await submit()
    expect(native.querySelector('[role="alert"]')?.textContent).toContain('already have')
    await click('Done')
    await click('Sibling profile')
    await click('Open')
    expect(dialog()).toBe(native)
    expect(field().value).toBe('')
    expect(native.querySelector('[role="alert"]')).toBeNull()
    expect(native.querySelector('.collection-picks')?.textContent).toContain('Sibling duplicate')
    expect(native.querySelector('.collection-picks')?.textContent).not.toContain('Primary duplicate')
    await draft('Sibling duplicate')
    await submit()
    expect(native.querySelector('[role="alert"]')?.textContent).toContain('already have')
    await click('Done')
    await click('Primary profile')
    await click('Open')
    expect(dialog()).toBe(native)
    expect(field().value).toBe('')
    expect(native.querySelector('[role="alert"]')).toBeNull()
    expect(localStorage.getItem(primarySlot)).toBe(primaryBefore)
    expect(localStorage.getItem(siblingSlot)).toBe(siblingBefore)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
  }
})
