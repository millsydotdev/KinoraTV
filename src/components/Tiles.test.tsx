// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from './Toast'
import { StoreProvider } from '../state/store'
import { PlaybackProvider } from '../state/playbackContext'
import { ChannelCard, PosterCard, WideCard } from './Tiles'
import type { Channel } from '../data/types'
import { StreamingCard } from './StreamingComponents'
import * as native from '../lib/native'
import * as refs from '../data/refs'
import { installContextMenuLayoutFixture } from '../lib/testFixtures/contextMenuLayout'
import { publishOwnedStalkerVod, retireOwnedStalkerVod } from '../lib/stalker'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('media-card touch context menu', () => {
  let host: HTMLDivElement
  let root: Root
  let currentPath = ''
  let contextMenuLayout: ReturnType<typeof installContextMenuLayoutFixture> | undefined

  function PathProbe() {
    currentPath = useLocation().pathname
    return null
  }

  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    contextMenuLayout?.mockRestore()
    contextMenuLayout = undefined
    vi.useRealTimers()
  })

  it('suppresses the release click after a long hold and opens the menu without document listeners per card', async () => {
    contextMenuLayout = installContextMenuLayoutFixture()
    const resolveMenu = vi.spyOn(refs, 'resolve')
    const documentClickSpy = vi.spyOn(document, 'addEventListener')
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <StoreProvider initialDemo>
            <PlaybackProvider>
              <ToastProvider>
                <PathProbe />
                <PosterCard to="/movies/low-orbit" title="Low Orbit" art="/art/posters/low-orbit.webp" />
              </ToastProvider>
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })
    expect(documentClickSpy.mock.calls.some(([type]) => type === 'click')).toBe(false)
    // A closed card does not resolve its menu owner. Opening still resolves
    // the exact live item and creates the same actions.
    expect(resolveMenu.mock.calls.filter(([ref]) => ref === 'movie:low-orbit')).toHaveLength(0)

    const card = host.querySelector<HTMLAnchorElement>('.card-poster')!
    const touchStart = new Event('touchstart', { bubbles: true })
    Object.defineProperty(touchStart, 'touches', {
      value: { length: 1, item: () => ({ clientX: 120, clientY: 90 }) },
    })
    await act(async () => {
      card.dispatchEvent(touchStart)
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    expect(resolveMenu.mock.calls.some(([ref]) => ref === 'movie:low-orbit')).toBe(true)
    resolveMenu.mockRestore()
    expect(document.body.querySelector('[role="menu"]')?.textContent).not.toContain('Watch Now')

    await act(async () => { card.dispatchEvent(new Event('touchend', { bubbles: true })) })
    const releaseClick = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
    await act(async () => { card.dispatchEvent(releaseClick) })
    expect(releaseClick.defaultPrevented).toBe(true)
    expect(currentPath).toBe('/')
  })

  it('uses the real adjustments mark for the Manage Collections submenu action', async () => {
    contextMenuLayout = installContextMenuLayoutFixture()
    const libraryStorageSlot='kinora.library.v2', preferencesStorageSlot='kinora.prefs.v2'
    const previous=[localStorage.getItem(libraryStorageSlot),localStorage.getItem(preferencesStorageSlot)]
    localStorage.setItem(libraryStorageSlot, JSON.stringify({favourites:[],watchlist:[],progress:{},watched:[],history:[],
      collections:[{id:'fixture-collection',name:'Owned collection',items:[],createdAt:1}],reminders:[],recentSearches:[]}))
    localStorage.setItem(preferencesStorageSlot,JSON.stringify({demoMode:false}))
    try {
      await act(async()=>root.render(<MemoryRouter initialEntries={['/']}><StoreProvider><PlaybackProvider><ToastProvider>
        <PosterCard to="/movies/low-orbit" title="Low Orbit" art="/art/posters/low-orbit.webp"/>
      </ToastProvider></PlaybackProvider></StoreProvider></MemoryRouter>))
      const card=host.querySelector<HTMLAnchorElement>('.card-poster')!
      await act(async()=>{card.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:120,clientY:90}))})
      const menu=document.body.querySelector('[role="menu"]')!
      const collection=menu.querySelector<HTMLButtonElement>('[data-menu-item-id="collection"]')!
      expect(collection.getAttribute('aria-haspopup')).toBe('menu')
      await act(async()=>collection.click())
      const submenu=document.body.querySelector('.ds-context-submenu')!
      const manage=[...submenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(row=>row.textContent==='Manage Collections...')!
      expect(manage).toBeTruthy()
      expect(manage.querySelector('.tabler-icon-adjustments-horizontal')).toBeTruthy()
      expect(manage.querySelector('.tabler-icon-home,.tabler-icon-help-circle')).toBeNull()
      await act(async()=>manage.click())
      expect(document.body.textContent).toContain('Add to a collection')
      expect(document.body.textContent).toContain('Owned collection')
      // Opening a management destination does not change the collection data.
      expect(JSON.parse(localStorage.getItem(libraryStorageSlot)!).collections).toEqual([{id:'fixture-collection',name:'Owned collection',items:[],createdAt:1}])
    } finally {
      for(const [i,name] of [libraryStorageSlot,preferencesStorageSlot].entries()){
        if(previous[i]===null)localStorage.removeItem(name)
        else localStorage.setItem(name,previous[i]!)
      }
    }
  })

})

describe('wide-card interaction semantics', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('loads the local movie and episode through their exact native artwork owners and retires a late previous image', async () => {
    const image = 'data:image/png;base64,iVBORw=='
    const oldImage = 'data:image/png;base64,AAAA'
    let finishOld: (value: string) => void = () => {}
    const shell = vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const loader = vi.spyOn(native, 'loadLocalMediaArtwork').mockImplementation((id, role) => {
      if (id === 'old-film' && role === 'backdrop') return new Promise(resolve => { finishOld = resolve })
      if (id === 'owned-episode' && role === 'still') return Promise.resolve(image)
      return Promise.resolve(null)
    })
    const render = (ref: string, title: string, art: string) => act(async () => {
      root.render(<MemoryRouter initialEntries={['/']}>
        <StoreProvider initialDemo={false}>
          <PlaybackProvider><ToastProvider>
            <WideCard to={`/watch/${encodeURIComponent(ref)}`} artworkRef={ref}
              title={title} art={art} eager />
          </ToastProvider></PlaybackProvider>
        </StoreProvider>
      </MemoryRouter>)
    })
    try {
      await render('local-movie:old-film', 'Film', '/home/example/library/old-poster.jpg')
      expect(loader).toHaveBeenCalledWith('old-film', 'backdrop', true)
      expect(loader).toHaveBeenCalledWith('old-film', 'poster', true)
      expect(host.querySelector('.card-wide img')).toBeNull()

      loader.mockClear()
      await render('local-episode:owned-episode', 'Episode', '/home/example/library/series-poster.jpg')
      expect(loader).toHaveBeenCalledWith('owned-episode', 'still', true)
      expect(loader).not.toHaveBeenCalledWith('owned-episode', 'poster', true)
      expect(host.querySelector('.card-wide img')?.getAttribute('src')).toBe(image)
      await act(async () => { finishOld(oldImage) })
      expect(host.querySelector('.card-wide img')?.getAttribute('src')).toBe(image)
      expect(host.innerHTML).not.toContain('/home/example/library/')
    } finally {
      loader.mockRestore()
      shell.mockRestore()
    }
  })

  it('updates mounted exact Stalker cards on cold publication, same-ref refresh and retirement without stale item refs',async()=>{
    const id='pl-card-owner',other='pl-card-other'
    const receipt=(owner:string,publication:number):native.OwnedStalkerSourceReceipt=>({
      source:{id:owner,name:owner,origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,channels:[]},
      catalogue:{ownerId:owner,publication,name:owner,genres:[],channels:[],vod:[{id:'7',name:'Same title',hasPoster:true,year:'2024',categoryId:null}]}
    })
    const first='data:image/png;base64,AAAB',second='data:image/png;base64,AAAC'
    const read=vi.spyOn(native,'loadOwnedStalkerArtwork').mockImplementation(async(owner,p)=>owner===id?(p===11?first:second):null)
    const unrelated=vi.spyOn(native,'loadCachedArtwork').mockResolvedValue(null)
    const ref='movie:stalker:stalker-vod-'+id+'.37',wrong='movie:stalker:stalker-vod-'+other+'.37'
    const to='/watch/'+encodeURIComponent(ref)
    try{
      await act(async()=>root.render(<MemoryRouter initialEntries={['/']}><StoreProvider initialDemo={false}><PlaybackProvider><ToastProvider>
        <PosterCard to={to} itemRef={wrong} title="Same title" art="https://example.invalid/wrong.png"/>
        <StreamingCard to={to} itemRef={wrong} title="Same title" layout="poster" art="https://example.invalid/wrong.png"/>
        <WideCard to={to} itemRef={wrong} title="Same title" art="https://example.invalid/wrong.png" eager/>
      </ToastProvider></PlaybackProvider></StoreProvider></MemoryRouter>))
      const images=()=>[...host.querySelectorAll('img:not(.art-ambient-blur)')].map(i=>i.getAttribute('src'))
      expect(images()).toEqual([])
      await act(async()=>{publishOwnedStalkerVod(receipt(other,10));publishOwnedStalkerVod(receipt(id,11))})
      // The two non-eager cards use ArtImage's actual 600ms safety fallback
      // when the observer has not delivered an intersection in this renderer.
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,650))})
      expect(images()).toEqual([first,first,first])
      await act(async()=>{publishOwnedStalkerVod(receipt(id,12))})
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,650))})
      expect(images()).toEqual([second,second,second])
      expect(read.mock.calls.every(([owner])=>owner===id)).toBe(true)
      expect(unrelated).not.toHaveBeenCalled()
      await act(async()=>retireOwnedStalkerVod(id))
      expect(images()).toEqual([])
    }finally{await act(async()=>{retireOwnedStalkerVod(id);retireOwnedStalkerVod(other)});read.mockRestore();unrelated.mockRestore()}
  })

  it('keeps local role and owner across poster, wide and streaming layouts without unrelated provider keys', async () => {
    const poster = 'data:image/png;base64,iVBORw=='
    const still = 'data:image/png;base64,AAAA'
    const shell = vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const loader = vi.spyOn(native, 'loadLocalMediaArtwork').mockImplementation(async (id, role) =>
      id === 'owned-series' && role === 'poster' ? poster :
      id === 'owned-film' && role === 'poster' ? poster :
      id === 'owned-episode' && role === 'still' ? still : null)
    const provider = vi.spyOn(native, 'loadXtreamArtwork').mockResolvedValue(null)
    const badKey = 'different-source:movie:42:poster:' + 'b'.repeat(24)
    const render = (card: React.ReactNode) => act(async () => {
      root.render(<MemoryRouter initialEntries={['/']}><StoreProvider initialDemo={false}>
        <PlaybackProvider><ToastProvider>{card}</ToastProvider></PlaybackProvider>
      </StoreProvider></MemoryRouter>)
    })
    const decode = async (selector: string, src: string, width: number, height: number) => {
      const img = host.querySelector<HTMLImageElement>(selector)!
      expect(img.getAttribute('src')).toBe(src)
      Object.defineProperties(img, { naturalWidth: { value: width, configurable: true }, naturalHeight: { value: height, configurable: true } })
      await act(async () => img.dispatchEvent(new Event('load')))
    }
    try {
      await render(<PosterCard to="/library?tab=local" itemRef="local-series:owned-series" title="Series"
        localMedia={{ id:'wrong-series', artworkPath:'/art/wrong-series.jpg' }} artworkKey={badKey} />)
      expect(loader).toHaveBeenCalledWith('owned-series','poster',true)
      expect(loader.mock.calls.some(([id]) => id==='wrong-series')).toBe(false)
      expect(provider).not.toHaveBeenCalled()
      await decode('.card-media img:not(.art-ambient-blur)', poster, 60, 100)
      expect(host.querySelector('.card-media')?.getAttribute('data-artwork-role')).toBe('series-poster')
      expect(host.innerHTML).not.toContain('/art/wrong-series.jpg')

      loader.mockClear()
      await render(<PosterCard to="/watch/local-episode%3Aowned-episode" itemRef="local-episode:owned-episode"
        title="Episode" artworkKey={badKey} />)
      expect(loader.mock.calls).toEqual([['owned-episode','still',true]])
      expect(provider).not.toHaveBeenCalled()
      await decode('.card-media img:not(.art-ambient-blur)', still, 100, 60)
      expect(host.querySelector('.card-media')?.getAttribute('data-artwork-role')).toBe('episode-still')

      loader.mockClear()
      await render(<StreamingCard to="/watch/local-episode%3Aowned-episode" itemRef="local-episode:owned-episode"
        title="Episode" layout="poster" art="/owned/episode.jpg" artworkKey={badKey} />)
      expect(loader.mock.calls).toEqual([['owned-episode','still',true]])
      expect(provider).not.toHaveBeenCalled()
      await decode('.streaming-card-art img:not(.art-ambient-blur)', still, 100, 60)
      expect(host.querySelector('.streaming-card-art')?.getAttribute('data-artwork-role')).toBe('episode-still')

      for (const mode of ['wide','streaming'] as const) {
        loader.mockClear()
        await render(mode==='wide' ? <WideCard to="/watch/local-movie%3Aowned-film" itemRef="local-movie:owned-film"
            title="Film" art="/owned/film-poster.jpg" artworkKey={badKey} backdropArtworkKey={badKey} eager />
          : <StreamingCard to="/watch/local-movie%3Aowned-film" itemRef="local-movie:owned-film"
            title="Film" art="/owned/film-poster.jpg" artworkKey={badKey} layout="landscape" />)
        expect(loader).toHaveBeenCalledWith('owned-film','backdrop',true)
        expect(loader).toHaveBeenCalledWith('owned-film','poster',true)
        expect(provider).not.toHaveBeenCalled()
        const selector = mode==='wide'?'.card-media':'.streaming-card-art'
        await decode(selector+' img:not(.art-ambient-blur)', poster, 60, 100)
        expect(host.querySelector(selector)?.getAttribute('data-artwork-role')).toBe('source-portrait-fallback')
        expect(host.querySelector(selector)?.classList.contains('is-portrait-art')).toBe(true)
        expect(host.querySelector(selector+' img:not(.art-ambient-blur)')?.getAttribute('alt')).toBe('Film poster (backdrop unavailable)')
      }
    } finally {
      loader.mockRestore(); provider.mockRestore(); shell.mockRestore()
    }
  })

  it('declines mismatched provider art owner or role and only attempts the selected title backdrop and poster', async () => {
    const digest = 'b'.repeat(24)
    const ref = 'movie:xt:xt-one:42'
    const poster = `xt-one:movie:42:poster:${digest}`
    const backdrop = `xt-one:movie:42:backdrop:${digest}`
    const artLoader = vi.spyOn(native, 'loadXtreamArtwork').mockResolvedValue(null)
    const render = (artworkKey: string, backdropArtworkKey: string) => act(async () => {
      root.render(<MemoryRouter initialEntries={['/']}>
        <StoreProvider initialDemo={false}><PlaybackProvider><ToastProvider>
          <WideCard to={`/watch/${encodeURIComponent(ref)}`} artworkRef={ref}
            title="Selected Film" artworkKey={artworkKey} backdropArtworkKey={backdropArtworkKey} eager />
        </ToastProvider></PlaybackProvider></StoreProvider>
      </MemoryRouter>)
    })
    try {
      await render(poster.replace('xt-one','xt-other'), backdrop.replace('movie','series'))
      expect(artLoader).not.toHaveBeenCalled()
      expect(host.querySelector('.xtream-art-fallback')?.getAttribute('aria-label')).toBe('Selected Film, artwork unavailable')
      await render(backdrop, poster)
      expect(artLoader).not.toHaveBeenCalled()
      expect(host.querySelector('.xtream-art img')).toBeNull()
      await render(poster, backdrop.replace('xt-one','xt-other'))
      expect(artLoader.mock.calls).toEqual([[poster]])
      artLoader.mockClear()
      await render(poster, backdrop)
      expect(artLoader.mock.calls).toEqual([[backdrop], [poster]])
    } finally {
      artLoader.mockRestore()
    }
  })

  it('keeps dismissal and options controls outside the destination link', async () => {
    const onDismiss = vi.fn()
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <StoreProvider initialDemo>
            <PlaybackProvider>
              <ToastProvider>
                <WideCard to="/movies/low-orbit" title="Low Orbit" onDismiss={onDismiss} />
              </ToastProvider>
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const link = host.querySelector<HTMLAnchorElement>('a.card-wide-primary')!
    expect(link.querySelector('button')).toBeNull()
    expect(link.hasAttribute('data-rail-primary')).toBe(true)

    const dismiss = host.querySelector<HTMLButtonElement>('.card-dismiss-btn')!
    expect(dismiss.closest('a')).toBeNull()
    await act(async () => { dismiss.click() })
    expect(onDismiss).toHaveBeenCalledOnce()
  })
})


describe('channel card identity is independent of logo and schedule badges',()=>{
 it('keeps exact normalized station identities, full long titles and separate exact source links even when initials collide',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const row=(id:string,name:string,number:number,logoUrl:string|null=null):Channel=>({id,name,number,group:'Authored',categories:['Authored'],logoUrl,mark:{text:'AA',tone:'#264765'},streamUrl:null,hd:true,sourceId:'owned-source',tvgId:id})
  const long='Authored Extended Station Name With Distinguishing Suffix 017'
  const channels=[row('owned-a','UK| Authored Alpha HD',1),row('owned-b','UK| Authored Beta HD',2),row('owned-c',long,3,'data:image/png;base64,iVBORw==')]
  try{
   await act(async()=>root.render(<MemoryRouter><StoreProvider initialDemo={false}><ToastProvider>
    {channels.map(channel=><ChannelCard key={channel.id} channel={channel} to={'/live?channel='+channel.id} at={0} format="24h"/>)}
   </ToastProvider></StoreProvider></MemoryRouter>))
   const cards=[...host.querySelectorAll('.channel-card')];expect(cards).toHaveLength(3)
   for(const [i,title] of ['Authored Alpha','Authored Beta',long].entries()){
    const card=cards[i]!,name=card.querySelector('.channel-wordmark')!,link=card.querySelector('.channel-card-primary')!,badge=card.querySelector('.card-top-badges')!
    expect(name.textContent).toBe(title);expect(name.getAttribute('title')).toBe(title);expect(link.getAttribute('aria-label')).toContain(title+':')
    expect(link.getAttribute('href')).toBe('/live?channel='+channels[i]!.id);expect(badge.contains(name)).toBe(false)
    expect(badge.textContent).toContain('Unverified');expect(card.querySelector('.channel-prog-title')?.textContent).toBe('No guide information')
   }
   expect(cards[0]?.querySelector('.card-top .channel-mark')?.textContent).toBe('AA')
   expect(cards[1]?.querySelector('.card-top .channel-mark')?.textContent).toBe('AA')
   expect(cards[2]?.querySelector('.card-top .channel-mark img')).not.toBeNull()
  }finally{await act(async()=>root.unmount());host.remove()}
 })
})
