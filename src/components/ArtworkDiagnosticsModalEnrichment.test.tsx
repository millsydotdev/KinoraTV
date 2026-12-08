// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from '../data/metadataProviders'
import { artworkEngine } from '../data/artworkEngine'
import * as native from '../lib/native'
import { ToastContext } from './Toast'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

describe('Artwork diagnostics enrichment feedback', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const toast = vi.fn()

  beforeEach(async () => {
    localStorage.clear()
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

  function renderModal(itemId: string) {
    root.render(
      <ToastContext.Provider value={toast}>
        <ArtworkDiagnosticsModal open onClose={() => {}} itemRef={itemId} title="Fixture Film" />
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
