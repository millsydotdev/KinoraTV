// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaCategoryPage } from './MediaCategoryPage'
import { ToastProvider } from './Toast'
import { StoreContext, StoreProvider, useStore } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import type { MediaResource } from '../data/personalLibrary'
import { DISCOVERED_RESOURCES, UNKNOWN_CATALOGUE_PUBLISHER } from '../data/discoveredResources'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const station: MediaResource = {
  id: 'test-live-station', name: 'Morning Signal', description: 'A live community station',
  resourceType: 'stream', category: 'radio', subcategory: 'community-radio',
  url: 'https://example.test/morning.mp3', provider: 'Morning Signal',
  discoveryUrl: 'https://example.test/station', dateDiscovered: '2026-01-01', lastVerified: '2026-01-01',
  verificationStatus: 'discovered', provides: 'Live radio', supportedByKinora: true, tags: ['community'],
  playbackUrl: 'https://example.test/morning.mp3', playbackType: 'audio',
}

const directory: MediaResource = {
  ...station, id: 'test-provider-directory', name: 'Station Index', description: 'Browse a list of stations',
  resourceType: 'directory', subcategory: 'internet-radio-directories',
  url: 'https://example.test/index', provider: 'Private directory', provides: 'A station catalogue',
  // A provider may link to a sample without representing that individual item.
  playbackUrl: 'https://example.test/sample.mp3',
}

const adultStation: MediaResource = {
  ...station, id: 'test-adult-station', name: 'Zeta Station', description: 'Erotic programming', tags: ['erotic'],
}

const fixtures = [directory, station, adultStation]

function MixedCategory() {
  const store = useStore()
  return (
    <StoreContext.Provider value={{ ...store, mediaLibrary: { ...store.mediaLibrary, allResources: fixtures } }}>
      <MediaCategoryPage categoryId="radio" />
    </StoreContext.Provider>
  )
}

function LegacyCreditCategory({ resource, onPlay }: {resource:MediaResource;onPlay:ReturnType<typeof useStore>['mediaLibrary']['playAudio']}) {
  const store = useStore()
  return <StoreContext.Provider value={{ ...store, mediaLibrary: { ...store.mediaLibrary, allResources: [resource], playAudio: onPlay } }}>
    <MediaCategoryPage categoryId={resource.category} />
  </StoreContext.Provider>
}

function EnableKidsMode() {
  const { activeProfile, updateProfile } = useProfiles()
  return <button type="button" aria-label="Enable Kids Mode" onClick={() => updateProfile(activeProfile.id, { isKids: true })}>Enable Kids Mode</button>
}

describe('MediaCategoryPage discovery result groups', () => {
  let host: HTMLDivElement
  let root: Root

  const section = (title: string) => [...host.querySelectorAll('section[aria-labelledby]')].find((element) => {
    const headingId = element.getAttribute('aria-labelledby')!
    return document.getElementById(headingId)?.textContent?.startsWith(title)
  })

  const setSearch = async (value: string) => {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search media and sources"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }

  beforeEach(async () => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ToastProvider>
            <ProfileProvider>
              <StoreProvider>
                <MixedCategory />
                <EnableKidsMode />
              </StoreProvider>
            </ProfileProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
  })

  it('renders a direct station separately from a private directory even if the directory links to a sample', () => {
    const notice = host.querySelector('aside[aria-label="Discovery catalogue information"]')
    expect(notice?.textContent).toContain('individual items have been imported')
    expect(notice?.textContent).toContain('playback is available')
    expect(notice?.querySelector('a[href="/sources"]')?.textContent).toBe('Manage sources')
    expect(notice?.querySelector('a[href="/library"]')?.textContent).toBe('Open Library')

    const media = section('Direct media')
    const sources = section('Discovery sources')
    expect(media?.textContent).toContain('Morning Signal')
    expect(media?.textContent).not.toContain('Station Index')
    expect(media?.querySelector('button[aria-label="Play stream"]')).toBeTruthy()
    expect(sources?.textContent).toContain('Station Index')
    expect(sources?.textContent).toContain('Private directory')
    expect(sources?.textContent).not.toContain('Morning Signal')
    expect(sources?.querySelector('button[aria-label="Play stream"]')).toBeNull()
    expect(sources?.querySelector('button[aria-label="Open details for Station Index"]')).toBeTruthy()
  })

  it('pauses and resumes the current stream from its card and detail actions', async () => {
    const cardAction = (label: string) =>
      section('Direct media')!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)

    await act(async () => { cardAction('Play stream')!.click() })
    expect(cardAction('Pause')).toBeTruthy()
    await act(async () => { cardAction('Pause')!.click() })
    expect(cardAction('Play stream')).toBeTruthy()
    await act(async () => { cardAction('Play stream')!.click() })

    await act(async () => {
      section('Direct media')!.querySelector<HTMLButtonElement>('button[aria-label="Open details for Morning Signal"]')!.click()
    })
    const detailAction = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find((button) => button.textContent?.trim() === label)
    await act(async () => { detailAction('Pause Audio')!.click() })
    expect(detailAction('Play Stream')).toBeTruthy()
  })

  it('uses the same exact legacy catalogue publisher policy in direct playback as in cards', async () => {
    const source = DISCOVERED_RESOURCES.find(resource => resource.id === 'res-music-imslp')!
    // Authored historical saved-record shape; no network or playback is executed.
    const resource: MediaResource = {...source, resourceType:'stream', playbackType:'audio', provider:source.provides, artworkUrl:undefined}
    const play = vi.fn<ReturnType<typeof useStore>['mediaLibrary']['playAudio']>()
    await act(async () => root.render(<MemoryRouter><ToastProvider><ProfileProvider><StoreProvider>
      <LegacyCreditCategory resource={resource} onPlay={play}/>
    </StoreProvider></ProfileProvider></ToastProvider></MemoryRouter>))
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Play stream"]')!
    expect(button).toBeTruthy()
    await act(async () => button.click())
    expect(play).toHaveBeenCalledWith(expect.objectContaining({id:resource.id,provider:UNKNOWN_CATALOGUE_PUBLISHER}))
    expect(resource.provider).toBe(source.provides)
  })

  it('closes an open unsafe resource detail when Kids Mode is enabled', async () => {
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Open details for Zeta Station"]')!.click()
    })
    expect(host.textContent).toContain('Zeta Station')
    expect(host.querySelector('button[aria-label="Play stream"]')).toBeTruthy()

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Enable Kids Mode"]')!.click())

    expect(host.textContent).not.toContain('Zeta Station')
  })

  it('returns keyboard reset focus to search and pointer reset focus to the filter group', async () => {
    await setSearch('nothing matches this catalogue term')
    const reset = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Reset all filters')!
    reset.focus()
    expect(document.activeElement).toBe(reset)

    await act(async () => reset.click())
    const filters = host.querySelector('[role="group"][aria-label="Catalogue filters"]')
    expect(reset.isConnected).toBe(false)
    expect(filters).toBeTruthy()
    const search = host.querySelector<HTMLInputElement>('[type="search"]')!
    expect(document.activeElement).toBe(search)
    expect(search.value).toBe('')
    expect(section('Discovery sources')?.textContent).toContain('Station Index')
    await setSearch('nothing matches this catalogue term')
    const pointerReset = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Reset all filters')!
    await act(async () => pointerReset.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })))
    expect(pointerReset.isConnected).toBe(false)
    expect(document.activeElement).toBe(filters)
    expect(search.value).toBe('')
  })

  it('keeps search and favourites working for both types without merging their sections', async () => {
    await setSearch('Morning')
    expect(section('Direct media')?.textContent).toContain('Morning Signal')
    expect(section('Discovery sources')).toBeUndefined()

    await setSearch('Station Index')
    expect(section('Direct media')).toBeUndefined()
    expect(section('Discovery sources')?.textContent).toContain('Station Index')

    await setSearch('')
    await act(async () => {
      host.querySelectorAll<HTMLButtonElement>('button[aria-label="Add to favourites"]').forEach((button) => button.click())
    })
    const favourites = [...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')]
      .find((button) => button.textContent === 'Favourites')!
    await act(async () => favourites.click())
    expect(section('Favourite direct media')?.textContent).toContain('Morning Signal')
    expect(section('Favourite discovery sources')?.textContent).toContain('Station Index')

    await act(async () => {
      section('Favourite discovery sources')?.querySelector<HTMLButtonElement>('button[aria-label="Remove from favourites"]')?.click()
    })
    expect(section('Favourite discovery sources')).toBeUndefined()
    expect(section('Favourite direct media')?.textContent).toContain('Morning Signal')
  })
})
