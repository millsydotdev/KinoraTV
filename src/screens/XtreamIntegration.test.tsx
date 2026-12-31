// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { deriveChannelBadges } from '../lib/qualityBadges'
import { IngestError, type SavedXtreamSource } from '../lib/native'
import { ProfileProvider, useProfiles } from '../state/profiles'
import type {
  XtreamCatalogue,
  XtreamConnectionReport,
} from '../lib/native'
import { StoreProvider, useStore } from '../state/store'
import { AddSource, Sources } from './Sources'

const mockNative = vi.hoisted(() => ({
  testXtreamConnection: vi.fn(),
  connectXtream: vi.fn(),
  inNativeShell:vi.fn(()=>false),
  prepareXtreamSource:vi.fn(),
  cancelPreparedXtreamSource:vi.fn(),
  commitPreparedXtreamSource:vi.fn(),
  disconnectXtream: vi.fn(),
  openXtreamStream: vi.fn(),
  openStream: vi.fn(),
  loadXtreamVodDetails: vi.fn(),
  loadXtreamEpg: vi.fn(),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
}))

vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  testXtreamConnection: mockNative.testXtreamConnection,
  connectXtream: mockNative.connectXtream,
  inNativeShell:mockNative.inNativeShell,
  prepareXtreamSource:mockNative.prepareXtreamSource,
  cancelPreparedXtreamSource:mockNative.cancelPreparedXtreamSource,
  commitPreparedXtreamSource:mockNative.commitPreparedXtreamSource,
  disconnectXtream: mockNative.disconnectXtream,
  openXtreamStream: mockNative.openXtreamStream,
  openStream: mockNative.openStream,
  loadXtreamVodDetails: mockNative.loadXtreamVodDetails,
  loadXtreamEpg: mockNative.loadXtreamEpg,
  loadSources: mockNative.loadSources,
  saveSources: mockNative.saveSources,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

function TestInspector({ onStore }: { onStore: (s: ReturnType<typeof useStore>) => void }) {
  const s = useStore()
  onStore(s)
  return null
}

const sampleReport: XtreamConnectionReport = {
  success: true,
  message: 'Provider connected successfully.',
  capabilities: {
    hasLive: true,
    hasVod: true,
    hasSeries: true,
    hasEpg: true,
    hasCatchup: true,
    liveCount: 120,
    vodCount: 450,
    seriesCount: 35,
    liveCategoriesCount: 8,
    vodCategoriesCount: 12,
    seriesCategoriesCount: 5,
  },
  userInfo: {
    username: 'testuser',
    status: 'Active',
    expDate: '2027-12-31',
    isTrial: '0',
    activeCons: '1',
    maxConnections: '2',
    createdAt: '1600000000',
    auth: 1,
  },
  serverInfo: {
    url: 'provider.example',
    port: '8080',
    httpsPort: '8080',
    serverProtocol: 'https',
    rtmpPort: '8880',
    timezone: 'UTC',
    timeNow: '2026-11-15 00:00:00',
  },
}

const sampleCatalogue: XtreamCatalogue = {
  movies: [
    {
      id: '101',
      name: 'Inception',
      categoryId: '10',
      categoryName: 'Sci-Fi',
      rating: 8.8,
      plot: 'A thief steals corporate secrets through dream-sharing technology.',
      extension: 'mp4',
      artworkKey: 'xtream:vod:101',
      year: 2010,
    },
  ],
  series: [
    {
      id: '201',
      name: 'Planet Earth',
      categoryId: '20',
      categoryName: 'Documentary',
      rating: 9.5,
      plot: 'A documentary series exploring natural habitats.',
      extension: 'mp4',
      artworkKey: 'xtream:series:201',
      year: 2006,
    },
  ],
  liveStreams: [
    {
      id: '301',
      num: 1,
      name: 'BBC News HD',
      streamType: 'live',
      streamIcon: 'https://img.example/bbc.png',
      epgChannelId: 'bbc.news.uk',
      categoryId: '1',
      categoryIds: ['1'],
      tvArchive: 1,
      tvArchiveDuration: 7,
      artworkKey: 'xtream:live:301',
    },
    {
      id: '302',
      num: 2,
      name: 'Sky Sports Premier League',
      streamType: 'live',
      streamIcon: 'https://img.example/skysports.png',
      epgChannelId: 'sky.sports.uk',
      categoryId: '2',
      categoryIds: ['2'],
      tvArchive: 0,
      tvArchiveDuration: 0,
      artworkKey: 'xtream:live:302',
    },
  ],
  liveCategories: [
    { id: '1', name: 'News', parentId: null },
    { id: '2', name: 'Sports', parentId: null },
  ],
  vodCategories: [
    { id: '10', name: 'Sci-Fi', parentId: null },
  ],
  seriesCategories: [
    { id: '20', name: 'Documentary', parentId: null },
  ],
  capabilities: sampleReport.capabilities,
  userInfo: sampleReport.userInfo,
  serverInfo: sampleReport.serverInfo,
}

describe('Xtream Codes IPTV Provider Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockNative.inNativeShell.mockReturnValue(false)
    mockNative.cancelPreparedXtreamSource.mockResolvedValue(true)
    mockNative.loadSources.mockResolvedValue({
      version: 2,
      playlists: [],
      sources: [],
      guides: [],
      mappings: [],
      xtream: [],
      notice:null,
    })
    mockNative.saveSources.mockResolvedValue(undefined)
    mockNative.disconnectXtream.mockResolvedValue(undefined)
  })

  afterEach(() => {
    if (root) {
      act(() => { root.unmount() })
    }
    if (host && host.parentNode) {
      host.parentNode.removeChild(host)
    }
  })

  it('explains a refused saved-provider reconnect and retries without replacing its peers', async () => {
    const source: SavedXtreamSource = { id: 'xt-retry-a', name: 'Fixture Provider A', addedAt: 1000, lastSuccess: 1000,
      movies: 0, series: 0, liveChannels: 0, hasLive: false, hasVod: false, hasSeries: false,
      hasEpg: false, hasCatchup: false, status: null, expDate: null, enabled: true }
    const peer = { ...source, id: 'xt-retry-b', name: 'Fixture Provider B' }
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockResolvedValue({ sources: [], guides: [], mappings: [], xtreamSources: [source, peer], notice: null })
    const prepared = { sourceId: source.id, movies: 1, series: 1, liveChannels: 2, liveCategories: 2,
      vodCategories: 1, seriesCategories: 1, hasEpg: true, hasCatchup: true, status: 'Active', expDate: null }
    mockNative.prepareXtreamSource.mockResolvedValueOnce({ ...prepared, token: 'a'.repeat(32) })
      .mockResolvedValueOnce({ ...prepared, token: 'b'.repeat(32) })
    mockNative.commitPreparedXtreamSource.mockRejectedValueOnce(new IngestError('cancelled', 'Provider setup was not committed.'))
      .mockResolvedValueOnce({ source: { ...source, lastSuccess: 2000, movies: 1, series: 1, liveChannels: 2 }, catalogue: sampleCatalogue })
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 }]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    let store!: ReturnType<typeof useStore>
    await act(async () => root.render(<MemoryRouter initialEntries={['/sources/add?kind=xtream&source=' + source.id]}>
      <ProfileProvider><StoreProvider><ToastProvider><TestInspector onStore={value => { store = value }} />
        <Routes><Route path="/sources/add" element={<AddSource />} /><Route path="/sources" element={<Sources />} /></Routes>
      </ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>))
    await act(async () => {})
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.includes(label))!
    const fill = async () => act(async () => {
      const fields: [string, string][] = [['input[type="url"]', 'https://fixture.example'], ['input[autocomplete="username"]', 'fixture-user'], ['input[type="password"]', 'fixture-password']]
      for (const [selector, value] of fields) {
        const field = host.querySelector(selector)
        if (!(field instanceof HTMLInputElement)) throw new Error(`Missing reconnect input: ${selector}`)
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    const review = async () => {
      await fill()
      await act(async () => button('Reconnect & Refresh').click())
      await act(async () => button('Continue').click())
      await act(async () => button('Add Provider Source').click())
    }
    await review()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No changes were saved by this reconnect. Enter your login again to retry.')
    expect(store.xtreamSources.map(row => row.id)).toEqual([source.id, peer.id])
    expect(store.xtreamSources.find(row => row.id === source.id)?.lastSuccess).toBe(1000)
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('')
    expect(host.textContent).not.toContain('Reconnected Fixture Provider A')
    await review()
    expect(mockNative.commitPreparedXtreamSource).toHaveBeenCalledTimes(2)
    expect(store.xtreamSources.find(row => row.id === source.id)?.lastSuccess).toBe(2000)
    expect(store.xtreamSources.find(row => row.id === peer.id)?.lastSuccess).toBe(1000)
    expect(host.textContent).toContain('Reconnected Fixture Provider A')
  })

  it('tests connection and reports provider capabilities honestly', async () => {
    mockNative.testXtreamConnection.mockResolvedValue(sampleReport)

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/sources/add?kind=xtream']}>
          <StoreProvider>
            <ToastProvider>
              <Routes>
                <Route path="/sources/add" element={<AddSource />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const urlInput = host.querySelector<HTMLInputElement>('input[type="url"]')!
    const textInputs = host.querySelectorAll<HTMLInputElement>('input[type="text"]')
    const passInput = host.querySelector<HTMLInputElement>('input[type="password"]')!
    const usernameInput = textInputs[0]!

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(urlInput, 'https://provider.example:8080')
      urlInput.dispatchEvent(new Event('input', { bubbles: true }))

      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(usernameInput, 'testuser')
      usernameInput.dispatchEvent(new Event('input', { bubbles: true }))

      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(passInput, 'secret123')
      passInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const testBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Test Connection'))!
    expect(testBtn).toBeDefined()

    await act(async () => {
      testBtn.click()
    })

    expect(mockNative.testXtreamConnection).toHaveBeenCalledWith('https://provider.example:8080', 'testuser', 'secret123')

    const bodyText = host.textContent ?? ''
    expect(bodyText).toContain('Provider connected successfully.')
    expect(bodyText).toContain('Live services: 120 entries across 8 categories')
    expect(bodyText).toContain('Saved credentials are encrypted by the native app')
    expect(bodyText).toContain('Movies / VOD: 450 titles across 12 categories')
    expect(bodyText).toContain('Series: 35 series across 5 categories')
    expect(bodyText).toContain('EPG Guide: Available')
    expect(bodyText).toContain('Catch-up TV: Supported')
    expect(bodyText).toContain('Account Status: Active (Expires: 2027-12-31)')
  })

  it('retires a held provider A and a reviewed B on query-only owner navigation', async()=>{
    const a:SavedXtreamSource={id:'xt-route-owner-a',name:'Authored Route A',addedAt:1000,lastSuccess:1000,movies:0,series:0,
      liveChannels:0,hasLive:false,hasVod:false,hasSeries:false,hasEpg:false,hasCatchup:false,status:null,expDate:null,enabled:true}
    const b:SavedXtreamSource={...a,id:'xt-route-owner-b',name:'Authored Route B'}
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockResolvedValue({sources:[],guides:[],mappings:[],xtreamSources:[a,b],notice:null})
    const prepared=(sourceId:string,token:string,movies:number)=>({sourceId,token,movies,series:0,liveChannels:0,
      liveCategories:0,vodCategories:1,seriesCategories:0,hasEpg:false,hasCatchup:false,status:null,expDate:null})
    let finishA:()=>void=()=>{throw Error('Provider A has not been admitted')}
    mockNative.prepareXtreamSource.mockImplementationOnce((sourceId:string)=>new Promise(resolve=>{
      finishA=()=>resolve(prepared(sourceId,'a'.repeat(32),11))
    })).mockImplementationOnce(async(sourceId:string)=>prepared(sourceId,'b'.repeat(32),22))
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    const route=(id:string)=>'/sources/add?kind=xtream&source='+id
    await act(async()=>root.render(<MemoryRouter initialEntries={[route(a.id)]}><ProfileProvider><StoreProvider><ToastProvider>
      <Link to={route(a.id)}>Fixture route A</Link><Link to={route(b.id)}>Fixture route B</Link>
      <Routes><Route path="/sources/add" element={<AddSource/>}/></Routes>
    </ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>));await act(async()=>{})
    const input=(selector:string,value:string)=>{
      const field=host.querySelector<HTMLInputElement>(selector)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value)
      field.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(el=>el.textContent?.includes(label))!
    const link=(label:string)=>[...host.querySelectorAll<HTMLAnchorElement>('a')].find(el=>el.textContent===label)!
    const fill=async(suffix:string)=>act(async()=>{
      input('input[type="url"]','https://fixture-'+suffix+'.example')
      input('input[autocomplete="username"]','authored-'+suffix)
      input('input[type="password"]','disposable-'+suffix)
    })
    await fill('a')
    await act(async()=>button('Reconnect & Refresh').click())
    expect(mockNative.prepareXtreamSource).toHaveBeenCalledWith(a.id,true,'https://fixture-a.example','authored-a','disposable-a')
    await act(async()=>link('Fixture route B').click())
    expect(host.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe('')
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('')
    await act(async()=>finishA())
    expect(mockNative.cancelPreparedXtreamSource).toHaveBeenCalledWith('a'.repeat(32))
    expect(host.textContent).not.toContain('Provider services discovered')
    await fill('b')
    await act(async()=>button('Reconnect & Refresh').click())
    expect(mockNative.prepareXtreamSource).toHaveBeenLastCalledWith(b.id,true,'https://fixture-b.example','authored-b','disposable-b')
    expect(host.textContent).toContain('Movies / VOD: 22 titles')
    await act(async()=>button('Continue').click())
    expect(host.textContent).toContain(b.name)
    expect(button('Add Provider Source')).toBeDefined()
    await act(async()=>link('Fixture route A').click())
    expect(mockNative.cancelPreparedXtreamSource).toHaveBeenCalledWith('b'.repeat(32))
    expect(host.textContent).not.toContain('Single unified provider source')
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('')
    expect(mockNative.commitPreparedXtreamSource).not.toHaveBeenCalled()
    expect(mockNative.disconnectXtream).not.toHaveBeenCalled()
  })

  it('retires reviewed provider occurrences on same-source and profile ABA, and a batched route round-trip',async()=>{
    const a:SavedXtreamSource={id:'xt-setup-aba-a',name:'Authored ABA A',addedAt:1000,lastSuccess:1000,movies:0,series:0,
      liveChannels:0,hasLive:false,hasVod:false,hasSeries:false,hasEpg:false,hasCatchup:false,status:null,expDate:null,enabled:true}
    const b:SavedXtreamSource={...a,id:'xt-setup-aba-b',name:'Authored ABA B'}
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockResolvedValue({sources:[],guides:[],mappings:[],xtreamSources:[a,b],notice:null})
    let sequence=0
    mockNative.prepareXtreamSource.mockImplementation(async(sourceId:string)=>({
      sourceId,token:String(++sequence).repeat(32),movies:1,series:0,liveChannels:0,liveCategories:0,
      vodCategories:1,seriesCategories:0,hasEpg:false,hasCatchup:false,status:null,expDate:null
    }))
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'fixture-second-adult',name:'Other Adult',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:2}
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    const route=(id:string)=>'/sources/add?kind=xtream&source='+id
    let store!:ReturnType<typeof useStore>,profiles!:ReturnType<typeof useProfiles>,navigate!:ReturnType<typeof useNavigate>
    function OwnerInspection(){
      store=useStore();profiles=useProfiles();navigate=useNavigate();return null
    }
    await act(async()=>root.render(<MemoryRouter initialEntries={[route(a.id)]}><ProfileProvider><StoreProvider><ToastProvider>
      <OwnerInspection/><Routes><Route path="/sources/add" element={<AddSource/>}/></Routes>
    </ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>));await act(async()=>{})
    const input=(selector:string,value:string)=>{
      const field=host.querySelector<HTMLInputElement>(selector)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value)
      field.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(el=>el.textContent?.includes(label))!
    const review=async()=>{
      await act(async()=>{
        input('input[type="url"]','https://authored-aba.example')
        input('input[autocomplete="username"]','authored')
        input('input[type="password"]','disposable')
      })
      await act(async()=>button('Reconnect & Refresh').click())
      expect(host.textContent).toContain('Provider services discovered')
    }
    await review()
    const staleContinue=button('Continue')
    await act(async()=>{
      store.toggleXtreamSource(a.id,false);store.toggleXtreamSource(a.id,true)
      // Click the formerly reviewed form before React can publish the new row.
      staleContinue.click()
    })
    expect(host.textContent).not.toContain('Single unified provider source')
    expect(mockNative.cancelPreparedXtreamSource).toHaveBeenCalledWith('1'.repeat(32))
    await review()
    await act(async()=>button('Continue').click())
    const staleAdd=button('Add Provider Source')
    await act(async()=>{
      expect(profiles.switchProfileWithPin('fixture-second-adult').success).toBe(true)
      expect(profiles.switchProfileWithPin('default').success).toBe(true)
      staleAdd.click()
    })
    expect(mockNative.cancelPreparedXtreamSource).toHaveBeenCalledWith('2'.repeat(32))
    expect(mockNative.commitPreparedXtreamSource).not.toHaveBeenCalled()
    await review()
    await act(async()=>{
      navigate(route(b.id));navigate(route(a.id))
    })
    expect(mockNative.cancelPreparedXtreamSource).toHaveBeenCalledWith('3'.repeat(32))
    expect(host.textContent).not.toContain('Provider services discovered')
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('')
    expect(mockNative.commitPreparedXtreamSource).not.toHaveBeenCalled()
    expect(mockNative.disconnectXtream).not.toHaveBeenCalled()
  })

  it('zeros an internal Xtream draft when leaving its Radio route and retires same-query navigation',async()=>{
    mockNative.inNativeShell.mockReturnValue(true)
    let finish:()=>void=()=>{throw Error('Provider preview not admitted')}
    mockNative.prepareXtreamSource.mockImplementationOnce((sourceId:string)=>new Promise(resolve=>{
      finish=()=>resolve({sourceId,token:'d'.repeat(32),movies:7,series:0,liveChannels:0,
        liveCategories:0,vodCategories:1,seriesCategories:0,hasEpg:false,hasCatchup:false,status:null,expDate:null})
    }))
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'fixture-radio-secondary',name:'Other Adult',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:2}
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    let profiles!:ReturnType<typeof useProfiles>,navigate!:ReturnType<typeof useNavigate>
    function OwnerInspection(){profiles=useProfiles();navigate=useNavigate();return null}
    const route='/sources/add?kind=radio'
    await act(async()=>root.render(<MemoryRouter initialEntries={[route]}><ProfileProvider><StoreProvider><ToastProvider>
      <OwnerInspection/><Routes><Route path="/sources/add" element={<AddSource/>}/></Routes>
    </ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>));await act(async()=>{})
    const select=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')].find(el=>el.textContent?.includes(label))!
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(el=>el.textContent?.includes(label))!
    const field=(selector:string)=>host.querySelector<HTMLInputElement>(selector)!
    const input=(selector:string,value:string)=>{
      const el=field(selector)
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const fill=async()=>act(async()=>{
      input('input[type="url"]','https://authored-radio-route.example')
      input('input[autocomplete="username"]','authored')
      input('input[type="password"]','disposable')
    })
    expect(host.textContent).toContain('Audio Stream URL')
    await act(async()=>select('Movies & Series').click())
    await fill()
    expect(field('input[type="password"]').value).toBe('disposable')
    await act(async()=>select('Radio Stream').click())
    expect(host.textContent).toContain('Audio Stream URL')
    expect(field('input[inputmode="url"]').value).toBe('')
    expect(host.querySelector('input[type="password"]')).toBeNull()
    await act(async()=>{
      expect(profiles.switchProfileWithPin('fixture-radio-secondary').success).toBe(true)
      expect(profiles.switchProfileWithPin('default').success).toBe(true)
    })
    await act(async()=>select('Movies & Series').click())
    expect(field('input[type="url"]').value).toBe('')
    expect(field('input[autocomplete="username"]').value).toBe('')
    expect(field('input[type="password"]').value).toBe('')
    expect(mockNative.prepareXtreamSource).not.toHaveBeenCalled()
    await fill()
    await act(async()=>button('Connect & Import Provider Services').click())
    expect(mockNative.prepareXtreamSource).toHaveBeenCalledTimes(1)
    // Same exact query, new occurrence while an internal provider read is held.
    await act(async()=>navigate(route))
    expect(host.textContent).toContain('Audio Stream URL')
    await act(async()=>finish())
    expect(mockNative.cancelPreparedXtreamSource).toHaveBeenCalledWith('d'.repeat(32))
    expect(host.textContent).not.toContain('Provider services discovered')
    expect(field('input[inputmode="url"]').value).toBe('')
    expect(mockNative.commitPreparedXtreamSource).not.toHaveBeenCalled()
    expect(mockNative.disconnectXtream).not.toHaveBeenCalled()
  })

  it('does not report a held connection test for a changed or restored credential draft', async()=>{
    let finish:()=>void=()=>{throw Error('Connection test has not been admitted')}
    mockNative.testXtreamConnection.mockImplementationOnce(()=>new Promise(resolve=>{finish=()=>resolve(sampleReport)}))
    mockNative.testXtreamConnection.mockResolvedValueOnce({...sampleReport,message:'Fresh authored test result'})
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    await act(async()=>root.render(<MemoryRouter initialEntries={['/sources/add?kind=xtream']}><StoreProvider><ToastProvider>
      <Routes><Route path="/sources/add" element={<AddSource/>}/></Routes>
    </ToastProvider></StoreProvider></MemoryRouter>))
    const input=(selector:string,value:string)=>{
      const field=host.querySelector<HTMLInputElement>(selector)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value)
      field.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(el=>el.textContent?.includes(label))!
    await act(async()=>{
      input('input[type="url"]','https://fixture-test.example')
      input('input[autocomplete="username"]','authored')
      input('input[type="password"]','original-disposable')
    })
    await act(async()=>button('Test Connection').click())
    expect(mockNative.testXtreamConnection).toHaveBeenCalledTimes(1)
    await act(async()=>host.querySelector('form.add-form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
    expect(mockNative.prepareXtreamSource).not.toHaveBeenCalled()
    await act(async()=>input('input[type="password"]','changed-disposable'))
    await act(async()=>input('input[type="password"]','original-disposable'))
    expect(button('Testing connection…').disabled).toBe(true)
    // Native work can finish, but the result must not adopt the replacement draft.
    await act(async()=>finish())
    expect(host.textContent).not.toContain(sampleReport.message)
    expect(button('Test Connection').disabled).toBe(false)
    await act(async()=>button('Test Connection').click())
    expect(mockNative.testXtreamConnection).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Fresh authored test result')
    expect(mockNative.prepareXtreamSource).not.toHaveBeenCalled()
    expect(mockNative.commitPreparedXtreamSource).not.toHaveBeenCalled()
  })

  it('imports an Xtream provider as ONE managed source and integrates Live TV into store.channels', async () => {
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.prepareXtreamSource.mockImplementation(async (sourceId:string)=>({
      token:'a'.repeat(32),sourceId,movies:1,series:1,liveChannels:2,liveCategories:2,vodCategories:1,seriesCategories:1,
      hasEpg:true,hasCatchup:true,status:'Active',expDate:'1798761600',
    }))
    let resolveCommit!:(value:unknown)=>void
    mockNative.commitPreparedXtreamSource.mockImplementation((sourceId:string,_token:string,name:string)=>new Promise(resolve=>{
      resolveCommit=()=>resolve({source:{id:sourceId,name,addedAt:1000,lastSuccess:2000,movies:1,series:1,liveChannels:2,
        hasLive:true,hasVod:true,hasSeries:true,hasEpg:true,hasCatchup:true,status:'Active',enabled:true,expDate:'1798761600'},catalogue:sampleCatalogue})
    }))

    let storeRef: ReturnType<typeof useStore> | null = null

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/sources/add?kind=xtream']}>
          <StoreProvider>
            <ToastProvider>
              <TestInspector onStore={(s) => { storeRef = s }} />
              <Routes>
                <Route path="/sources/add" element={<AddSource />} />
                <Route path="/sources" element={<Sources />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const urlInput = host.querySelector<HTMLInputElement>('input[type="url"]')!
    const usernameInput = host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!
    const passInput = host.querySelector<HTMLInputElement>('input[type="password"]')!

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(urlInput, 'https://provider.example:8080')
      urlInput.dispatchEvent(new Event('input', { bubbles: true }))

      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(usernameInput, 'testuser')
      usernameInput.dispatchEvent(new Event('input', { bubbles: true }))

      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(passInput, 'secret123')
      passInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const submitBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Connect & Import Provider Services'))!
    await act(async () => {
      submitBtn.click()
    })

    // Advance to Step 2
    expect(host.textContent).toContain('Provider services discovered')
    expect(host.textContent).toContain('Live services: 2 across 2 categories')
    expect(host.textContent).toContain('Movies / VOD: 1 titles across 1 categories')
    expect(host.textContent).toContain('Series: 1 series across 1 categories')

    const continueBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Continue'))!
    await act(async () => {
      continueBtn.click()
    })

    // Advance to Step 3: preview never connects or publishes the provider.
    expect(mockNative.connectXtream).not.toHaveBeenCalled()
    expect(mockNative.commitPreparedXtreamSource).not.toHaveBeenCalled()
    expect(storeRef!.xtreamSources).toHaveLength(0)
    expect(host.textContent).toContain('Single unified provider source')
    const addBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Add Provider Source'))!
    await act(async () => {
      addBtn.click()
    })
    expect(storeRef!.xtreamSources).toHaveLength(0)
    expect(host.textContent).not.toContain('Added My provider')
    await act(async()=>resolveCommit(undefined))

    // Verify unified managed source exists in store
    expect(storeRef).not.toBeNull()
    const xtSources = storeRef!.xtreamSources
    expect(xtSources).toHaveLength(1)
    const src = xtSources[0]!
    expect(src.name).toBe('My provider')
    expect(src.liveChannels).toBe(2)
    expect(src.movies).toBe(1)
    expect(src.series).toBe(1)
    expect(src.hasLive).toBe(true)
    expect(src.hasVod).toBe(true)
    expect(src.hasSeries).toBe(true)
    expect(src.hasEpg).toBe(true)
    expect(src.hasCatchup).toBe(true)
    expect(src.enabled).toBe(true)

    // Verify Live TV channels are populated in store.channels
    const liveChannels = storeRef!.channels
    expect(liveChannels.some((c) => c.name === 'BBC News HD')).toBe(true)
    expect(liveChannels.some((c) => c.name === 'Sky Sports Premier League')).toBe(true)

    const bbc = liveChannels.find((c) => c.name === 'BBC News HD')!
    expect(bbc.group).toBe('News')
    expect(bbc.tvgId).toBe('bbc.news.uk')
    expect(bbc.streamUrl).toBe(`xtream://${src.id}/live/301`)
    // The source's untouched display name is not a structured resolution report.
    expect(bbc.hd).toBe(false)
    expect(deriveChannelBadges(bbc)).not.toContain('HD')
    const unlabelled = liveChannels.find((c) => c.name === 'Sky Sports Premier League')!
    expect(unlabelled.hd).toBe(false)
    expect(deriveChannelBadges(unlabelled)).not.toContain('HD')
  })

  it('toggles provider enabled state and updates Live TV channel availability', async () => {
    mockNative.connectXtream.mockResolvedValue(sampleCatalogue)

    let storeRef: ReturnType<typeof useStore> | null = null

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/sources']}>
          <StoreProvider>
            <ToastProvider>
              <TestInspector onStore={(s) => { storeRef = s }} />
              <Routes>
                <Route path="/sources" element={<Sources />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    // Add source directly through store
    const providerSource = {
      id: 'xt-source-1',
      name: 'Omni Provider',
      addedAt: Date.now(),
      lastSuccess: Date.now(),
      movies: 1,
      series: 1,
      liveChannels: 2,
      hasLive: true,
      hasVod: true,
      hasSeries: true,
      hasEpg: true,
      hasCatchup: true,
      status: 'Active',
      expDate: '2028-01-01',
      capabilities: sampleCatalogue.capabilities,
      userInfo: sampleCatalogue.userInfo,
      serverInfo: sampleCatalogue.serverInfo,
      connected: true,
      server: 'https://provider.example:8080',
      enabled: true,
    }

    await act(async () => {
      storeRef!.addXtreamSource(providerSource, sampleCatalogue)
    })

    // Enabled: Channels are present
    expect(storeRef!.channels.some((c) => c.name === 'BBC News HD')).toBe(true)

    // Disable provider
    await act(async () => {
      storeRef!.toggleXtreamSource('xt-source-1', false)
    })

    // Disabled: Channels should no longer appear in store.channels
    expect(storeRef!.channels.some((c) => c.name === 'BBC News HD')).toBe(false)

    // Re-enable provider
    await act(async () => {
      storeRef!.toggleXtreamSource('xt-source-1', true)
    })

    // Channels are present again
    expect(storeRef!.channels.some((c) => c.name === 'BBC News HD')).toBe(true)
  })

  async function openToggleFixture() {
    const source: SavedXtreamSource = {
      id: 'toggle-fixture', name: 'Fixture IPTV', addedAt: 1000, lastSuccess: 1000, movies: 0, series: 0,
      liveChannels: 0, hasLive: false, hasVod: false, hasSeries: false, hasEpg: false, hasCatchup: false,
      status: null, expDate: null, enabled: true,
    }
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockResolvedValue({ sources: [], guides: [], mappings: [], xtreamSources: [source], notice: null })
    let store!: ReturnType<typeof useStore>
    let profiles!: ReturnType<typeof useProfiles>
    function Inspector() {
      store = useStore()
      profiles = useProfiles()
      return <Sources />
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(<MemoryRouter initialEntries={['/sources']}>
      <StoreProvider><ToastProvider><Inspector /></ToastProvider></StoreProvider>
    </MemoryRouter>))
    const details = host.querySelector<HTMLButtonElement>('button[aria-label="Fixture IPTV, IPTV provider. Open details"]')!
    await act(async () => details.click())
    const panel = host.querySelector<HTMLElement>('dialog[open] .xtream-detail')!
    const toggle = panel.querySelector<HTMLButtonElement>('[role="switch"]')!
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    mockNative.saveSources.mockClear()
    return { panel, toggle, profiles, current: () => store }
  }

  it('keeps provider availability unchanged on restore refusal and lets the same switch retry', async () => {
    const { panel, toggle, profiles, current } = await openToggleFixture()
    const lease = profiles.acquireProfileRestoreLease(profiles.getProfileOwnershipSnapshot())
    expect(lease).not.toBeNull()
    try {
      await act(async () => { expect(await current().beginBackupSourceRestore(lease!)).toBe(true) })
      await act(async () => toggle.click())
      expect(toggle.getAttribute('aria-checked')).toBe('true')
      expect(current().xtreamSources[0]?.enabled).toBe(true)
      expect(mockNative.saveSources).not.toHaveBeenCalled()
      expect(panel.querySelector('[role="alert"]')?.textContent).toContain('Could not change provider availability')
      expect(host.textContent).not.toContain('Disabled Fixture IPTV')
    } finally {
      current().finishBackupSourceRestore(false, 'Restore stopped before writing.')
      lease?.release()
    }
    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(panel.querySelector('[role="alert"]')).toBeNull()
    expect(mockNative.saveSources).toHaveBeenCalledOnce()
    expect(mockNative.saveSources.mock.calls[0]![0].xtreamSources[0]).toMatchObject({ id: 'toggle-fixture', enabled: false })
  })

  it('shows a refused source write inside provider details without claiming durable availability', async () => {
    const { panel, toggle, current } = await openToggleFixture()
    mockNative.saveSources.mockRejectedValueOnce(new Error('Sensitive failure details'))
    await act(async () => toggle.click())
    expect(current().storageNotice).toBe('save-failed')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(panel.querySelector('[role="alert"]')?.textContent).toContain('Recent changes to your sources could not be saved')
    expect(panel.textContent).not.toContain('Provider configuration and credentials are saved')
    expect(host.textContent).not.toContain('Sensitive failure details')
    await act(async () => toggle.click())
    expect(current().storageNotice).toBeNull()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(panel.querySelector('[role="alert"]')).toBeNull()
    expect(mockNative.saveSources).toHaveBeenCalledTimes(2)
  })

  it('retains the actual provider removal dialog on known native refusal and publishes only exact durable retry', async () => {
    const a: SavedXtreamSource = {
      id:'xt-removal-a',name:'Owned Provider',addedAt:1000,lastSuccess:1000,movies:0,series:0,
      liveChannels:0,hasLive:false,hasVod:false,hasSeries:false,hasEpg:false,hasCatchup:false,
      status:null,expDate:null,enabled:true,
    }
    const sibling:SavedXtreamSource={...a,id:'xt-removal-b',name:'Peer Provider',addedAt:2000}
    let saved=[a,sibling]
    const nativeDocument=()=>({sources:[],guides:[],mappings:[],xtreamSources:saved,notice:null})
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockImplementation(async()=>nativeDocument())
    mockNative.disconnectXtream.mockRejectedValueOnce(new IngestError('cancelled','Authored exact refusal'))
    let confirm:()=>void=()=>{throw Error('Native removal not yet admitted')}
    mockNative.disconnectXtream.mockImplementationOnce(()=>new Promise(resolve=>{
      confirm=()=>{saved=[sibling];resolve({sourceId:a.id,cacheCleanupPending:false})}
    }))
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    const render=async()=>{await act(async()=>{
      root.render(<MemoryRouter initialEntries={['/sources']}><ProfileProvider><StoreProvider>
        <ToastProvider><Routes><Route path="/sources" element={<Sources/>}/></Routes></ToastProvider>
      </StoreProvider></ProfileProvider></MemoryRouter>)
    });await act(async()=>{})}
    const source=(name:string)=>host.querySelector<HTMLButtonElement>(`button[aria-label="${name}, IPTV provider. Open details"]`)
    const dialogButton=(name:string)=>[...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(button=>button.textContent?.trim()===name)!
    await render()
    expect(source(a.name)).not.toBeNull()
    expect(source(sibling.name)).not.toBeNull()
    await act(async()=>source(a.name)!.click())
    await act(async()=>dialogButton('Remove Provider').click())
    const ordinaryWrites=mockNative.saveSources.mock.calls.length
    await act(async()=>dialogButton('Remove source').click())
    expect(dialogButton('Retry removal')).toBeDefined()
    expect(host.querySelector('dialog[open] [role="alert"]')?.textContent).toContain('Could not confirm provider removal')
    expect(source(a.name)).not.toBeNull()
    expect(saved).toEqual([a,sibling])
    expect(host.textContent).not.toContain('Removed Owned Provider')
    await act(async()=>dialogButton('Retry removal').click())
    expect(dialogButton('Removing…')).toBeDefined()
    expect(host.querySelector('dialog[open] [role="status"]')?.textContent).toContain('Saving this change')
    expect(source(a.name)).not.toBeNull()
    expect(mockNative.disconnectXtream).toHaveBeenCalledTimes(2)
    await act(async()=>dialogButton('Removing…').click())
    expect(mockNative.disconnectXtream).toHaveBeenCalledTimes(2)
    expect(mockNative.disconnectXtream.mock.calls.every(([id,expected])=>id===a.id&&JSON.stringify(expected)===JSON.stringify(a))).toBe(true)
    await act(async()=>confirm())
    expect(source(a.name)).toBeNull()
    expect(source(sibling.name)).not.toBeNull()
    expect(saved).toEqual([sibling])
    expect(host.textContent).toContain('Removed Owned Provider')
    expect(mockNative.saveSources.mock.calls.length).toBe(ordinaryWrites)
    await act(async()=>root.unmount())
    root=createRoot(host)
    await render()
    expect(source(a.name)).toBeNull()
    expect(source(sibling.name)).not.toBeNull()
  })

  it('does not let an open provider confirmation remove a same-ID reconnect that commits while it is open', async()=>{
    const a:SavedXtreamSource={id:'xt-rebound',name:'Rebound Provider',addedAt:1000,lastSuccess:1000,movies:0,series:0,
      liveChannels:0,hasLive:false,hasVod:false,hasSeries:false,hasEpg:false,hasCatchup:false,status:null,expDate:null,enabled:true}
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockResolvedValue({sources:[],guides:[],mappings:[],xtreamSources:[a],notice:null})
    let finish:()=>void=()=>{throw Error('Reconnect not yet admitted')}
    mockNative.commitPreparedXtreamSource.mockImplementationOnce(()=>new Promise(resolve=>{
      finish=()=>resolve({source:{...a},catalogue:{movies:[],series:[],liveStreams:[],liveCategories:[],vodCategories:[],seriesCategories:[]}})
    }))
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    let store!:ReturnType<typeof useStore>
    await act(async()=>root.render(<MemoryRouter initialEntries={['/sources']}><ProfileProvider><StoreProvider><ToastProvider>
      <TestInspector onStore={value=>{store=value}}/><Routes><Route path="/sources" element={<Sources/>}/></Routes>
    </ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>));await act(async()=>{})
    const row=()=>host.querySelector<HTMLButtonElement>('button[aria-label="Rebound Provider, IPTV provider. Open details"]')
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(el=>el.textContent?.trim()===label)!
    await act(async()=>row()!.click())
    await act(async()=>button('Remove Provider').click())
    expect(button('Remove source')).toBeDefined()
    const revision=store.xtreamSourceRevisions[a.id]
    let reconnected!:ReturnType<typeof store.commitXtreamSource>
    await act(async()=>{reconnected=store.commitXtreamSource(a.id,'a'.repeat(32),a.name,()=>true)})
    expect(mockNative.commitPreparedXtreamSource).toHaveBeenCalledTimes(1)
    await act(async()=>button('Remove source').click())
    expect(mockNative.disconnectXtream).not.toHaveBeenCalled()
    expect(button('Retry removal')).toBeDefined()
    await act(async()=>{finish();await reconnected})
    expect(store.xtreamSourceRevisions[a.id]).not.toBe(revision)
    expect(row()).not.toBeNull()
    await act(async()=>button('Retry removal').click())
    expect(mockNative.disconnectXtream).not.toHaveBeenCalled()
    expect(host.querySelector('dialog[open] [role="alert"]')?.textContent).toContain('This provider changed after confirmation opened.')
    expect(button('Reopen provider to remove').disabled).toBe(true)
    expect(host.textContent).not.toContain('Removed Rebound Provider')
    expect(row()).not.toBeNull()
  })

  it('shows cold native provider cleanup pending without claiming empty Sources', async()=>{
    mockNative.inNativeShell.mockReturnValue(true)
    mockNative.loadSources.mockResolvedValue({sources:[],guides:[],mappings:[],xtreamSources:[],notice:'unreadable',providerCleanupPending:true})
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    await act(async()=>root.render(<MemoryRouter initialEntries={['/sources']}><StoreProvider><ToastProvider>
      <Routes><Route path="/sources" element={<Sources/>}/></Routes>
    </ToastProvider></StoreProvider></MemoryRouter>))
    await act(async()=>{})
    expect(host.textContent).toContain('Provider removal was saved, but cached file cleanup remains pending.')
    expect(host.textContent).toContain('Restart Kinora')
    expect(mockNative.disconnectXtream).not.toHaveBeenCalled()
    expect(mockNative.saveSources).not.toHaveBeenCalled()
  })

  it('removes an Xtream provider cleanly and evicts all associated media', async () => {
    let storeRef: ReturnType<typeof useStore> | null = null

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/sources']}>
          <StoreProvider>
            <ToastProvider>
              <TestInspector onStore={(s) => { storeRef = s }} />
              <Routes>
                <Route path="/sources" element={<Sources />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const providerSource = {
      id: 'xt-source-evict',
      name: 'Evictable Provider',
      addedAt: Date.now(),
      lastSuccess: Date.now(),
      movies: 1,
      series: 1,
      liveChannels: 2,
      hasLive: true,
      hasVod: true,
      hasSeries: true,
      hasEpg: true,
      hasCatchup: false,
      status: 'Active',
      expDate: null,
      capabilities: sampleCatalogue.capabilities,
      userInfo: sampleCatalogue.userInfo,
      serverInfo: sampleCatalogue.serverInfo,
      connected: true,
      server: 'https://provider.example:8080',
      enabled: true,
    }

    await act(async () => {
      storeRef!.addXtreamSource(providerSource, sampleCatalogue)
    })

    expect(storeRef!.xtreamSources).toHaveLength(1)
    expect(storeRef!.channels.some((c) => c.name === 'BBC News HD')).toBe(true)

    // Remove provider
    await act(async () => {
      storeRef!.removeXtreamSource('xt-source-evict')
    })

    expect(mockNative.disconnectXtream).not.toHaveBeenCalled() // Browser fixture owns no saved provider.
    expect(storeRef!.xtreamSources).toHaveLength(0)
    expect(storeRef!.channels.some((c) => c.name === 'BBC News HD')).toBe(false)
  })
})
