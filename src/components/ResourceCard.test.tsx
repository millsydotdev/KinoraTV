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
import { installContextMenuLayoutFixture } from '../lib/testFixtures/contextMenuLayout'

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
    installContextMenuLayoutFixture()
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

  it.each(['compact','poster'] as const)('keeps offline browser %s cards network-free and retries only the current cover on reconnect', async variant => {
    const first = 'https://images.example.test/first-cover.png'
    const second = 'https://images.example.test/second-cover.png'
    const local = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mNk+M9QzwAEAAH+Afm22o3NAAAAAElFTkSuQmCC'
    const descriptor = Object.getOwnPropertyDescriptor(navigator,'onLine')
    const network = (online: boolean) => {
      Object.defineProperty(navigator,'onLine',{configurable:true,value:online})
      window.dispatchEvent(new Event(online?'online':'offline'))
    }
    vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const guarded = vi.spyOn(native,'loadProgrammeArtwork')
    const render = (artworkUrl: string) => act(async () => root.render(
      <MemoryRouter><StoreProvider initialDemo><ToastProvider>
        <ResourceCard resource={{...resource,artworkUrl}} variant={variant} inLibrary={false} isFavourite={false}
          onToggleLibrary={vi.fn()} onToggleFavourite={vi.fn()} onOpenDetails={vi.fn()} />
      </ToastProvider></StoreProvider></MemoryRouter>,
    ))
    const image = () => host.querySelector<HTMLImageElement>('article.res-card img')
    const fallback = () => host.querySelector(variant==='compact'?'.res-compact-fallback':'.res-card-cinematic-fallback')
    try {
      network(false)
      await render(first)
      expect(image()).toBeNull()
      expect(fallback()).not.toBeNull()
      await render(second)
      expect(image()).toBeNull()
      expect(fallback()).not.toBeNull()
      await act(async()=>network(true))
      expect(image()?.getAttribute('src')).toBe(second)
      expect(image()?.getAttribute('src')).not.toBe(first)
      await act(async()=>network(false))
      expect(image()).toBeNull()
      expect(fallback()).not.toBeNull()
      await render(local)
      expect(image()?.getAttribute('src')).toBe(local)
      expect(guarded).not.toHaveBeenCalled()
    } finally {
      if(descriptor) Object.defineProperty(navigator,'onLine',descriptor)
      else Reflect.deleteProperty(navigator,'onLine')
    }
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
