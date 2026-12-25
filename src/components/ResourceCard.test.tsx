// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResourceCard } from './ResourceCard'
import * as native from '../lib/native'
import type { MediaResource } from '../data/personalLibrary'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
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
    vi.restoreAllMocks()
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
    expect(onOpenDetails).toHaveBeenCalledWith(primary)

    await act(async () => { host.querySelector<HTMLButtonElement>('.res-card-fav-btn')!.click() })
    expect(onToggleFavourite).toHaveBeenCalledOnce()
    expect(onOpenDetails).toHaveBeenCalledOnce()
  })

  it('renders an old duplicated catalogue provider as unknown and preserves true custom credit', async () => {
    const source = DISCOVERED_RESOURCES.find(item => item.id === 'res-edu-oxford-podcasts')!
    const legacy = { ...source, provider: source.provides, artworkUrl: undefined }
    const render = (item: MediaResource) => act(async () => root.render(<MemoryRouter><StoreProvider initialDemo><ToastProvider>
      <ResourceCard resource={item} inLibrary={false} isFavourite={false}
        onToggleLibrary={vi.fn()} onToggleFavourite={vi.fn()} onOpenDetails={() => {}} />
    </ToastProvider></StoreProvider></MemoryRouter>))
    await render(legacy)
    expect(host.querySelector('.res-card-provider')?.textContent).toBe('Publisher not listed')
    expect(host.querySelector('.res-card-desc')?.textContent).toBe(source.description)
    await render({...legacy,provider:'Explicit user publisher'})
    expect(host.querySelector('.res-card-provider')?.textContent).toBe('Explicit user publisher')
    expect(legacy.provider).toBe(source.provides)
  })

  it('routes the resource context menu to source actions, not title lists or invented links', async () => {
    const ownerFavourite = vi.fn(() => true), ownerSave = vi.fn(() => true)
    await act(async () => root.render(<MemoryRouter><StoreProvider initialDemo><ToastProvider>
      <ResourceCard resource={{...resource,url:'https://private.example/user/token'}} inLibrary={false} isFavourite={false}
        onToggleLibrary={ownerSave} onToggleFavourite={ownerFavourite} onOpenDetails={() => {}} />
    </ToastProvider></StoreProvider></MemoryRouter>))
    const primary=host.querySelector<HTMLButtonElement>('[data-rail-primary]')!
    primary.focus()
    await act(async () => primary.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true})))
    const menu=document.body.querySelector('[role="menu"]')!
    expect(menu).not.toBeNull()
    expect(menu.textContent).toContain('Copy Source ID')
    expect(menu.textContent).not.toContain('Watchlist')
    expect(menu.textContent).not.toContain('Mark as Watched')
    const item=[...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b=>b.textContent?.includes('Add to Favourites'))!
    await act(async () => item.click())
    expect(ownerFavourite).toHaveBeenCalledOnce()
    expect(ownerSave).not.toHaveBeenCalled()
  })

  it.each(['compact', 'wide'] as const)('exposes the same controlled enable switch in %s cards', async (variant) => {
    const onOpenDetails = vi.fn()
    const onToggleLibrary = vi.fn()
    const onToggleEnabled = vi.fn()
    function Card() {
      const [enabled, setEnabled] = useState(true)
      return <ResourceCard resource={resource} variant={variant} inLibrary isFavourite={false}
        isEnabled={enabled} onToggleLibrary={onToggleLibrary} onToggleFavourite={vi.fn()}
        onOpenDetails={onOpenDetails} onToggleEnabled={() => {
          onToggleEnabled()
          setEnabled((value) => !value)
        }} />
    }
    await act(async () => root.render(<MemoryRouter><StoreProvider initialDemo><ToastProvider>
      <Card />
    </ToastProvider></StoreProvider></MemoryRouter>))
    const toggle = host.querySelector<HTMLButtonElement>('button[role="switch"]')!
    expect(toggle.getAttribute('aria-label')).toBe('Enable Radio Browser')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    toggle.focus()
    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.getAttribute('aria-label')).toBe('Enable Radio Browser')
    expect(document.activeElement).toBe(toggle)
    expect(onToggleEnabled).toHaveBeenCalledOnce()
    expect(onOpenDetails).not.toHaveBeenCalled()
    expect(onToggleLibrary).not.toHaveBeenCalled()
  })

  it.each([
    ['compact', '.res-compact-fallback', 'load'],
    ['compact', '.res-compact-fallback', 'error'],
    ['poster', '.res-card-cinematic-fallback', 'load'],
    ['poster', '.res-card-cinematic-fallback', 'error'],
  ] as const)('keeps the %s artwork fallback (%s) while native bytes await %s', async (variant, fallbackSelector, outcome) => {
    const artworkUrl = 'https://images.example.test/radio-cover.png'
    // Happy DOM loads data URLs synchronously; use a local stand-in so the decode event is controlled.
    const artwork = 'blob:https://images.example.test/guarded-artwork'
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    let resolveArtwork!: (data: string) => void
    const load = vi.spyOn(native, 'loadProgrammeArtwork').mockReturnValue(
      new Promise<string>((resolve) => { resolveArtwork = resolve }),
    )

    await act(async () => {
      root.render(
        <MemoryRouter>
          <StoreProvider initialDemo>
            <ToastProvider>
              <ResourceCard
                resource={{ ...resource, artworkUrl }}
                variant={variant}
                inLibrary={false}
                isFavourite={false}
                onToggleLibrary={vi.fn()}
                onToggleFavourite={vi.fn()}
                onOpenDetails={vi.fn()}
              />
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })
    const card = host.querySelector('article.res-card')!
    expect(load).toHaveBeenCalledWith(artworkUrl)
    expect(card.querySelector(fallbackSelector)).not.toBeNull()
    expect(card.querySelector('img')).toBeNull()

    await act(async () => { resolveArtwork(artwork) })
    const image = card.querySelector('img')!
    expect(image.getAttribute('src')).toBe(artwork)
    expect(card.querySelector(fallbackSelector)).not.toBeNull()
    expect(image.style.opacity).toBe('0')

    await act(async () => { image.dispatchEvent(new Event(outcome)) })
    if (outcome === 'load') {
      expect(card.querySelector(fallbackSelector)).toBeNull()
      expect(image.style.opacity).toBe('')
    } else {
      expect(card.querySelector(fallbackSelector)).not.toBeNull()
      expect(card.querySelector('img')).toBeNull()
    }
  })
})
