// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResourceCard } from './ResourceCard'
import type { MediaResource } from '../data/personalLibrary'
import { StoreProvider } from '../state/store'
import { ToastProvider } from './Toast'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ResourceCard interaction semantics', () => {
  let host: HTMLDivElement
  let root: Root
  const resource: MediaResource = {
    id: 'radio-browser', name: 'Radio Browser', description: 'Radio directory', resourceType: 'directory',
    category: 'radio', subcategory: 'directories', url: 'https://example.org', provider: 'Example',
    discoveryUrl: 'https://example.org/about', dateDiscovered: '2026-01-01', lastVerified: '2026-01-01',
    verificationStatus: 'discovered', provides: 'Station directory', supportedByKinora: false, tags: [],
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('uses one primary button and keeps secondary actions independent', async () => {
    const onOpenDetails = vi.fn()
    const onToggleFavourite = vi.fn()
    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialDemo>
            <ToastProvider>
              <ResourceCard
                resource={resource}
                inLibrary={false}
                isFavourite={false}
                onToggleLibrary={vi.fn()}
                onToggleFavourite={onToggleFavourite}
                onOpenDetails={onOpenDetails}
              />
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const article = host.querySelector('article.res-card')!
    expect(article.hasAttribute('tabindex')).toBe(false)
    const primary = host.querySelector<HTMLButtonElement>('[data-rail-primary]')!
    expect(primary.type).toBe('button')
    expect(primary.getAttribute('aria-label')).toBe('Open details for Radio Browser')
    expect(primary.querySelector('button')).toBeNull()

    await act(async () => { primary.click() })
    expect(onOpenDetails).toHaveBeenCalledOnce()

    await act(async () => { host.querySelector<HTMLButtonElement>('.res-card-fav-btn')!.click() })
    expect(onToggleFavourite).toHaveBeenCalledOnce()
    expect(onOpenDetails).toHaveBeenCalledOnce()
  })
})
