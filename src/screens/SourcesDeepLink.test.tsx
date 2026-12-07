// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { StoreContext, StoreProvider, useStore } from '../state/store'
import { Sources } from './Sources'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const saved = { ...DISCOVERED_RESOURCES[0]!, id: 'my-fixture-source', name: 'Saved fixture source', artworkUrl: undefined }
const unsaved = { ...saved, id: 'unsaved-fixture-source', name: 'Unsaved fixture source' }
const fixtureSources = [{ resourceId: saved.id, resource: saved, addedAt: 1, isFavourite: false }]
const allResources = [saved, unsaved]
const verify = vi.fn()

function Fixture() {
  const store = useStore()
  const loc = useLocation()
  const mediaLibrary = {
    ...store.mediaLibrary,
    allResources,
    mySources: fixtureSources,
    verifyResourceNow: verify,
  }
  return (
    <StoreContext.Provider value={{ ...store, mediaLibrary }}>
      <Sources />
      <output data-location>{loc.search}</output>
    </StoreContext.Provider>
  )
}

let host: HTMLDivElement
let root: Root
async function mount(id: string) {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/sources?tab=my-sources&select=' + encodeURIComponent(id)]}>
        <ToastProvider>
          <StoreProvider>
            <Fixture />
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    )
  })
}

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
  verify.mockClear()
})

describe('Sources saved-source detail links', () => {
  it('opens the saved source without network verification and clears the selection when closed', async () => {
    await mount(saved.id)
    const dialog = document.querySelector('.res-detail-modal')?.closest('dialog')
    expect(dialog?.open).toBe(true)
    expect(dialog?.textContent).toContain(saved.name)
    expect(verify).not.toHaveBeenCalled()

    const close = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!
    await act(async () => { close.click() })
    expect(document.querySelector('.res-detail-modal')).toBeNull()
    expect(host.querySelector('[data-location]')?.textContent).toBe('?tab=my-sources')
  })

  it.each([unsaved.id, 'missing-fixture-source'])('does not open unsaved or unknown ID %s', async (id) => {
    await mount(id)
    expect(document.querySelector('.res-detail-modal')).toBeNull()
    expect(verify).not.toHaveBeenCalled()
  })
})
