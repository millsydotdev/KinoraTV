// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from '../data/metadataProviders'
import { artworkEngine, type ArtworkType } from '../data/artworkEngine'
import * as native from '../lib/native'
import { clearCustomArtworksForTesting, getCustomArtwork } from '../state/customArtwork'
import { ToastContext } from './Toast'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

describe('Artwork diagnostics enrichment feedback', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const toast = vi.fn()

  beforeEach(async () => {
    vi.restoreAllMocks()
    localStorage.clear()
    clearCustomArtworksForTesting()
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
    localStorage.clear()
    vi.restoreAllMocks()
  })

  function renderModal(itemId: string, onClose = () => {}, role?: ArtworkType) {
    root.render(
      <ToastContext.Provider value={toast}>
        <ArtworkDiagnosticsModal open onClose={onClose} itemRef={itemId} title="Fixture Film" role={role} />
      </ToastContext.Provider>,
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
    const setItem = localStorage.setItem.bind(localStorage)
    let refused = true
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (refused && key === 'kinora.artwork_registry.v1') throw new Error('Owned artwork write refused')
      setItem(key, value)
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
    const originalSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.custom_artwork.v1') throw new Error('Storage unavailable')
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
    Storage.prototype.setItem.call(localStorage, 'kinora.custom_artwork.v1', JSON.stringify({ [record.contentId]: record }))
    const originalSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.custom_artwork.v1') throw new Error('Storage unavailable')
      originalSetItem(key, value)
    })

    await act(async () => { renderModal('movie:custom-artwork-clear-failure', onClose) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.art-diag-custom-active button')!.click() })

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
