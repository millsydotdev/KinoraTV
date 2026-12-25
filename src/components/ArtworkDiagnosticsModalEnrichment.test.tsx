// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from '../data/metadataProviders'
import { artworkEngine, type ArtworkType } from '../data/artworkEngine'
import * as native from '../lib/native'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { clearCustomArtworksForTesting, getCustomArtwork } from '../state/customArtwork'
import { ToastContext } from './Toast'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

// Happy DOM Storage is a proxy. A Vitest spy can survive restoreAllMocks;
// bind the original methods before any fixture and explicitly restore them.
const originalSetItem = localStorage.setItem.bind(localStorage)
const originalGetItem = localStorage.getItem.bind(localStorage)
const fixtureSetItem = (writer: typeof localStorage.setItem) => Object.defineProperty(localStorage, 'setItem', {value: writer, configurable: true, writable: true})
const fixtureGetItem = (reader: typeof localStorage.getItem) => Object.defineProperty(localStorage, 'getItem', {value: reader, configurable: true, writable: true})
const restoreStorageFixture = () => { fixtureSetItem(originalSetItem); fixtureGetItem(originalGetItem) }

describe('Artwork diagnostics enrichment feedback', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const toast = vi.fn()

  beforeEach(async () => {
    vi.restoreAllMocks()
    restoreStorageFixture()
    localStorage.clear()
    clearCustomArtworksForTesting()
    seedProfileRegistryFixture('peer')
    toast.mockReset()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-test-key',
      movieProviderPriority: ['tmdb'],
    })
  })

  afterEach(async () => {
    await act(async () => { root.unmount() })
    host.remove()
    vi.restoreAllMocks()
    restoreStorageFixture()
    localStorage.clear()
  })

  function SwitchProfile() {
    const profiles=useProfiles()
    return <button type="button" onClick={()=>profiles.switchProfile('peer')}>Switch fixture profile</button>
  }

  function renderModal(itemId: string, onClose = () => {}, role?: ArtworkType, open = true, currentUrl?: string) {
    root.render(
      <ProfileProvider><ToastContext.Provider value={toast}><SwitchProfile/>
        <ArtworkDiagnosticsModal open={open} onClose={onClose} itemRef={itemId} title="Fixture Film" role={role} currentUrl={currentUrl} />
      </ToastContext.Provider></ProfileProvider>,
    )
  }

  function reEnrichButton() {
    return Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Re-enrich') || button.textContent?.includes('Refreshing...'),
    ) as HTMLButtonElement
  }

  it('waits for fixture artwork to be stored before reporting completion', async () => {
    let resolveFetch!: (response: string | null) => void
    const response = new Promise<string | null>((resolve) => { resolveFetch = resolve })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockReturnValue(response)

    await act(async () => { renderModal('movie:diagnostics-success-fixture') })
    await act(async () => { reEnrichButton().click() })

    expect(reEnrichButton().textContent).toContain('Refreshing...')
    expect(toast).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())

    await act(async () => {
      resolveFetch(JSON.stringify({ results: [{
        id: 987654,
        title: 'Fixture Film',
        release_date: '2024-01-01',
        poster_path: '/fixture-poster.jpg',
        backdrop_path: null,
      }] }))
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Artwork updated for Fixture Film'))
    })

    expect(reEnrichButton().textContent).toContain('Re-enrich')
  })

  it('does not claim a backdrop update when only a poster was stored', async () => {
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(JSON.stringify({ results: [{
      id: 987651, title: 'Fixture Film', release_date: '2024-01-01',
      poster_path: '/fixture-poster.jpg', backdrop_path: null,
    }] }))
    const id = 'movie:diagnostics-other-role-fixture'
    await act(async () => { renderModal(id, undefined, 'movie-backdrop') })
    await act(async () => {
      reEnrichButton().click()
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('No new artwork was stored for this role.'))
    })
    expect(artworkEngine.getArtwork(id, 'movie-backdrop')).toBeNull()
    expect(artworkEngine.getArtwork(id, 'movie-poster')).not.toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('this role')
  })

  it('does not publish an unpersisted artwork write and lets a retry save it', async () => {
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(JSON.stringify({ results: [{
      id: 987652, title: 'Fixture Film', release_date: '2024-01-01',
      poster_path: '/fixture-poster.jpg', backdrop_path: null,
    }] }))
    let refused = true
    fixtureSetItem((key, value) => {
      if (refused && key === 'kinora.artwork_registry.v1') throw new Error('Owned artwork write refused')
      originalSetItem(key, value)
    })
    const id = 'movie:diagnostics-refused-registry-fixture'
    await act(async () => { renderModal(id) })
    await act(async () => {
      reEnrichButton().click()
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('No artwork was added')))
    })
    expect(artworkEngine.getArtwork(id, 'movie-poster')).toBeNull()
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Artwork updated'))
    refused = false
    await act(async () => {
      reEnrichButton().click()
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Artwork updated for Fixture Film'))
    })
    const stored = JSON.parse(localStorage.getItem('kinora.artwork_registry.v1') ?? '{}')
    expect(stored['movie-poster:'+id]?.contentId).toBe(id)
  })

  it('reports when the provider fixture fails instead of claiming a refresh', async () => {
    vi.spyOn(native, 'fetchMetadata').mockRejectedValue(new Error('Fixture provider failure'))

    await act(async () => { renderModal('movie:diagnostics-failure-fixture') })
    await act(async () => {
      reEnrichButton().click()
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('No artwork was added. Check metadata settings or try again later.'))
    })

    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Refreshed metadata enrichment'))
    expect(reEnrichButton().textContent).toContain('Re-enrich')
  })

  it('reports when custom artwork cannot be persisted and keeps the editor open', async () => {
    const onClose = vi.fn()
    fixtureSetItem((key, value) => {
      if (key === 'kinora.custom_artwork.v1') return // silent storage refusal
      originalSetItem(key, value)
    })

    await act(async () => { renderModal('movie:custom-artwork-storage-failure', onClose) })
    const input = host.querySelector<HTMLInputElement>('input[placeholder^="Paste custom image URL"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'https://images.example/poster.jpg')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      host.querySelector<HTMLFormElement>('.art-diag-input-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(toast).toHaveBeenCalledWith('Could not save custom artwork. Check local storage and try again.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('refuses an editor opened under a former active profile', async () => {
    const onClose=vi.fn()
    await act(async()=>{renderModal('movie:former-owner',onClose)})
    const input=host.querySelector<HTMLInputElement>('input[placeholder^="Paste custom image URL"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'https://images.example/poster.jpg')
      input.dispatchEvent(new Event('input',{bubbles:true}))
      Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Switch fixture profile')!.click()
    })
    const form=host.querySelector<HTMLFormElement>('.art-diag-input-form')!
    expect(form.querySelector('button')?.disabled).toBe(true)
    await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})
    expect(getCustomArtwork('movie:former-owner','movie-poster')).toBeUndefined()
    expect(onClose).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Custom artwork assigned'))
  })

  it('retires an open draft on A-to-B profile and title retargeting until an explicit reopen', async () => {
    const onClose=vi.fn()
    const input=()=>host.querySelector<HTMLInputElement>('input[placeholder^="Paste custom image URL"]')!
    const enter=(value:string)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input(),value)
      input().dispatchEvent(new Event('input',{bubbles:true}))
    }
    const submit=()=>host.querySelector<HTMLFormElement>('.art-diag-input-form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))
    await act(async()=>{renderModal('movie:owner-a-title',onClose,'movie-poster')})
    await act(async()=>enter('https://images.example/a-only.jpg'))
    expect(input().value).toBe('https://images.example/a-only.jpg')
    const raw=localStorage.getItem('kinora.custom_artwork.v1')
    await act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Switch fixture profile')!.click()})
    expect(localStorage.getItem('kinora.active_profile.v1')).toContain('peer')
    await act(async()=>{renderModal('movie:owner-b-title',onClose,'movie-backdrop')})
    expect(input().value).toBe('')
    expect(input().disabled).toBe(true)
    expect(host.textContent).toContain('Close and reopen')
    await act(async()=>{submit()})
    expect(localStorage.getItem('kinora.custom_artwork.v1')).toBe(raw)
    expect(onClose).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Custom artwork assigned'))
    await act(async()=>{renderModal('movie:owner-b-title',onClose,'movie-backdrop',false)})
    await act(async()=>{renderModal('movie:owner-b-title',onClose,'movie-backdrop',true)})
    expect(input().value).toBe('')
    expect(input().disabled).toBe(false)
    await act(async()=>enter('https://images.example/b-only.jpg'))
    await act(async()=>{submit()})
    expect(getCustomArtwork('movie:owner-a-title','movie-poster')).toBeUndefined()
    expect(getCustomArtwork('movie:owner-b-title','movie-backdrop')?.dataUrl).toBe('https://images.example/b-only.jpg')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('retires a same-profile title draft and does not re-admit it on an A-to-B-to-A target return', async () => {
    const onClose=vi.fn()
    const input=()=>host.querySelector<HTMLInputElement>('input[placeholder^="Paste custom image URL"]')!
    await act(async()=>{renderModal('movie:target-a',onClose)})
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input(),'https://images.example/a-only.jpg')
      input().dispatchEvent(new Event('input',{bubbles:true}))
    })
    expect(input().value).toContain('a-only')
    await act(async()=>{renderModal('movie:target-b',onClose)})
    expect(input().disabled).toBe(true)
    expect(input().value).toBe('')
    await act(async()=>{renderModal('movie:target-a',onClose)})
    expect(input().disabled).toBe(true)
    await act(async()=>{host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})
    expect(localStorage.getItem('kinora.custom_artwork.v1')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('retires held retries by exact URL, including A-to-B-to-A, without discarding the override draft', async () => {
    const item='movie:retry-owner'
    const a='https://images.example/a.jpg', b='https://images.example/b.jpg'
    const pending:Array<{key:string;url:string|null;resolve:(value:string|null)=>void;reject:(error:Error)=>void}>=[]
    await act(async()=>{renderModal(item,undefined,'movie-poster',true,a)})
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'getArtworkFailure').mockReturnValue({reason:'timeout',retryAfterMs:8000})
    vi.spyOn(native,'loadCachedArtwork').mockImplementation((key,url,force)=>{
      if(!force) return Promise.resolve(null)
      return new Promise((resolve,reject)=>pending.push({key,url,resolve,reject}))
    })
    await act(async()=>{renderModal(item,undefined,'movie-poster',true,a)})
    const input=()=>host.querySelector<HTMLInputElement>('input[placeholder^="Paste custom image URL"]')!
    const retry=()=>Array.from(host.querySelectorAll('button')).find(button=>/Retry now|Retrying/.test(button.textContent??''))!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input(),'https://images.example/custom-draft.jpg')
      input().dispatchEvent(new Event('input',{bubbles:true}))
      retry().click()
    })
    expect(pending[0]).toMatchObject({key:`art:${item}:${a}`,url:a})
    expect(retry().disabled).toBe(true)
    await act(async()=>{renderModal(item,undefined,'movie-poster',true,b)})
    expect(input().value).toContain('custom-draft')
    expect(retry().disabled).toBe(false)
    await act(async()=>{retry().click()})
    expect(pending[1]).toMatchObject({key:`art:${item}:${b}`,url:b})
    await act(async()=>{renderModal(item,undefined,'movie-poster',true,a)})
    expect(retry().disabled).toBe(false)
    await act(async()=>{retry().click()})
    expect(pending[2]).toMatchObject({key:`art:${item}:${a}`,url:a})
    await act(async()=>{pending[0]!.reject(new Error('Old A'));pending[1]!.resolve(null)})
    expect(retry().disabled).toBe(true)
    expect(toast).not.toHaveBeenCalledWith('Artwork retry failed. Try again.')
    await act(async()=>{pending[2]!.resolve(null)})
    expect(retry().disabled).toBe(false)
    expect(input().value).toContain('custom-draft')
    expect(localStorage.getItem('kinora.custom_artwork.v1')).toBeNull()
  })

  it('does not emit a stale save-failure toast if the unconfirmed storage event changes the owner synchronously', async () => {
    const onClose=vi.fn()
    await act(async()=>{renderModal('movie:unconfirmed-owner',onClose)})
    const input=host.querySelector<HTMLInputElement>('input[placeholder^="Paste custom image URL"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'https://images.example/unconfirmed.jpg')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const artworkStorageSlot='kinora.custom_artwork.v1'
    let refused=false
    fixtureGetItem(k=>{if(k===artworkStorageSlot&&refused)throw Error('Readback refused');return originalGetItem(k)})
    fixtureSetItem((k,v)=>{originalSetItem(k,v);if(k===artworkStorageSlot)refused=true})
    const retire=()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Switch fixture profile')!.click()
    window.addEventListener('kinora:custom-artwork-changed',retire,{once:true})
    try {
      await act(async()=>{host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})
      expect(localStorage.getItem('kinora.active_profile.v1')).toContain('peer')
      expect(onClose).not.toHaveBeenCalled()
      expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('custom artwork'))
      expect(JSON.parse(originalGetItem(artworkStorageSlot)!)).toHaveProperty('movie:unconfirmed-owner')
    } finally {
      window.removeEventListener('kinora:custom-artwork-changed',retire)
      vi.restoreAllMocks()
      restoreStorageFixture()
    }
  })

  it('keeps a custom override when clearing it cannot be persisted', async () => {
    const onClose = vi.fn()
    const record = {
      id: 'fixture-custom-artwork',
      contentId: 'movie:custom-artwork-clear-failure',
      title: 'Fixture Film',
      artworkType: 'movie-poster',
      aspectRatio: '2:3',
      dataUrl: 'https://images.example/poster.jpg',
      fileName: 'fixture',
      fileSize: 0,
      width: 0,
      height: 0,
      mimeType: 'image/jpeg',
      assignedAt: 1,
      updatedAt: 1,
    } as const
    originalSetItem('kinora.custom_artwork.v1', JSON.stringify({ [record.contentId]: record }))
    fixtureSetItem((key, value) => {
      if (key === 'kinora.custom_artwork.v1') throw new Error('Storage unavailable')
      originalSetItem(key, value)
    })

    await act(async () => { renderModal('movie:custom-artwork-clear-failure', onClose) })
    const clearButton=host.querySelector<HTMLButtonElement>('.art-diag-custom-active button')!
    expect(clearButton.disabled).toBe(false)
    await act(async () => { clearButton.click() })

    expect(toast).toHaveBeenCalledWith('Could not clear custom artwork. Check local storage and try again.')
    expect(onClose).not.toHaveBeenCalled()
    expect(getCustomArtwork(record.contentId, 'movie-poster')).toEqual(record)
  })

  it('shares the result for duplicate requests that are already queued', async () => {
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValue(JSON.stringify({ results: [] }))
    const candidate = { id: 'movie:diagnostics-pending-duplicate-fixture', title: 'No Match Fixture', type: 'movie' as const }

    const first = artworkEngine.requestEnrichment(candidate)
    const duplicate = artworkEngine.requestEnrichment(candidate)
    expect(duplicate).toBe(first)

    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    await expect(first).resolves.toBe(false)
  })
})
