// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { StoreContext, StoreProvider, useStore } from '../state/store'
import { AddSource, Sources } from './Sources'
import type { StorageNotice } from '../lib/native'
import * as native from '../lib/native'
import { savePodcastSubscription, removePodcastSubscription, podcastStorageKey, PODCAST_SUBSCRIPTIONS_STORAGE_KEY } from '../state/podcastSubscriptions'
import type { PodcastFeed } from '../lib/podcast/types'
import type { Source } from '../data/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const saved = { ...DISCOVERED_RESOURCES[0]!, id: 'my-fixture-source', name: 'Saved fixture source', artworkUrl: undefined }
const unsaved = { ...saved, id: 'unsaved-fixture-source', name: 'Unsaved fixture source' }
const fixtureSources = [{ resourceId: saved.id, resource: saved, addedAt: 1, isFavourite: false }]
const allResources = [saved, unsaved]
const verify = vi.fn()

function Fixture({ storageNotice, add = false, sources }: { storageNotice?: StorageNotice; add?: boolean; sources?: Source[] }) {
  const store = useStore()
  const loc = useLocation()
  const mediaLibrary = {
    ...store.mediaLibrary,
    allResources,
    mySources: fixtureSources,
    verifyResourceNow: verify,
  }
  return (
    <StoreContext.Provider value={{ ...store, mediaLibrary, ...(sources ? { sources } : {}), ...(storageNotice ? { storageNotice } : {}) }}>
      {add ? <AddSource /> : <Sources />}
      <output data-location>{loc.search}</output>
    </StoreContext.Provider>
  )
}

let host: HTMLDivElement
let root: Root
async function mount(id: string, route?:string, storageNotice?:StorageNotice, add=false, sources?:Source[]) {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[route??('/sources?tab=my-sources&select=' + encodeURIComponent(id))]}>
        <ToastProvider>
          <StoreProvider>
            <Fixture storageNotice={storageNotice} add={add} sources={sources} />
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


describe('Sources authoritative indexed podcast count',()=>{
  const feed:PodcastFeed={id:'owned-feed',feedUrl:'https://example.test/owned.rss',title:'Owned indexed feed',description:'',author:'',artworkUrl:undefined,categories:[],episodesCount:0}
  it('counts one authoritative feed alongside resource links without treating it as a duplicated resource',async()=>{
    await mount('','/sources')
    await act(async()=>{expect(await savePodcastSubscription(feed,[],'default')).toBe(true)})
    expect(host.textContent).toContain('Configured sources: 1')
    expect(host.textContent).toContain('Podcast feeds are configured')
    expect(host.textContent).not.toContain('No sources yet')
    expect(host.textContent).toContain('My Sources (1 resource · 1 feed)')
    await act(async()=>{expect(await removePodcastSubscription(feed.id,'default')).toBe(true)})
    expect(host.textContent).not.toContain('Podcast feeds are configured')
    expect(host.textContent).toContain('No sources yet')
  })
  it('does not claim empty when saved podcast index is unreadable',async()=>{
    localStorage.setItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,'default'),'{malformed')
    await mount('','/sources')
    expect(host.textContent).toContain('Saved podcast feeds unavailable')
    expect(host.textContent).toContain('Podcast feed count unavailable')
    expect(host.textContent).not.toContain('No sources yet')
  })
})

describe('Sources empty Active Sources actions', () => {
  it('shows one Add Source action only for verified empty inventory and keeps the header action when populated', async () => {
    await mount('', '/sources')
    expect(host.textContent).toContain('No sources yet')
    expect(host.querySelectorAll('a[data-tour="source-add"]')).toHaveLength(1)
    expect(host.querySelector('a.sources-add-header')).toBeNull()
    await act(async () => root.unmount())
    host.remove()

    const sample: Source = {
      id: 'sample-active-source', name: 'Sample active source', kind: 'm3u', url: 'https://example.test/sample.m3u',
      addedAt: 1, lastChecked: null, status: 'pending', streams: null, scan: null, history: [], refreshInterval: 'manual',
    }
    await mount('', '/sources', undefined, false, [sample])
    expect(host.querySelector('a.sources-add-header')).not.toBeNull()
    expect(host.textContent).toContain('Sample active source')
    await act(async () => root.unmount())
    host.remove()

    await mount('', '/sources', 'unreadable')
    expect(host.querySelector('a.sources-add-header')).not.toBeNull()
    expect(host.querySelector('a[aria-label="Add a feed or personal resource"]')).not.toBeNull()
    await act(async () => root.unmount())
    host.remove()

    await mount('', '/sources?tab=my-sources')
    expect(host.querySelector('a.sources-add-header')).not.toBeNull()
  })
})

describe('Saved source configuration recovery fence presentation',()=>{
  it.each(['unreadable','newer-version'] as const)('reports unknown configured sources and keeps independent feed counts (%s)',async notice=>{
    const feed:PodcastFeed={id:'fence-independent-feed',feedUrl:'https://example.test/fence.rss',title:'Independent authored feed',description:'',author:'',artworkUrl:undefined,categories:[],episodesCount:0}
    await mount('','/sources',notice)
    await act(async()=>{expect(await savePodcastSubscription(feed,[],'default')).toBe(true)})
    expect(host.textContent).toContain('Saved sources unavailable')
    expect(host.textContent).toContain('Other configured sources: 1')
    expect(host.textContent).toContain('Saved playlist, guide and IPTV provider count unavailable')
    expect(host.textContent).not.toContain('No sources yet')
    expect(host.querySelector('a[aria-label="Add a feed or personal resource"]')?.getAttribute('href')).toContain('kind=podcast')
    expect(host.querySelector('a[href="/sources/add?kind=stalker"]')).toBeNull()
  })
  it('does not present an affected direct Add route as writeable while source configuration is unknown',async()=>{
    await mount('','/sources/add?kind=xtream','unreadable',true)
    expect(host.textContent).toContain('Source configuration unavailable')
    expect(host.querySelector('input[type="password"]')).toBeNull()
    expect(host.textContent).toContain('Add an independent feed')
    expect(host.textContent).toContain('Your saved sources could not be read. They are left untouched, and changes are not saved this session.')
    expect(host.textContent).toContain('Restart Kinora to try reading the saved sources again before editing.')
  })
  it.each(['/sources/add?kind=xtream','/sources/add?kind=podcast'])('never cleans a guide that was not imported when leaving %s',async route=>{
    const cleanup=vi.spyOn(native,'removeGuide')
    try{
      await mount('',route,'unreadable',true)
      if(route.endsWith('podcast')) expect(host.textContent).not.toContain('M3U Playlist')
      await act(async()=>root.render(null))
      expect(cleanup).not.toHaveBeenCalled()
    }finally{
      cleanup.mockRestore()
    }
  })
})
