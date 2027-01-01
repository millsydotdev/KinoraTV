// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaServerModal } from './MediaServerModal'
import { ToastContext } from './Toast'
import { useMediaServers } from '../state/mediaServers'
import { mediaServerManager, MEDIA_SERVERS_STORAGE_KEY, MEDIA_SERVER_ITEMS_STORAGE_KEY, type MediaServerConfig } from '../lib/mediaServer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const server: MediaServerConfig = {
  id: 'catalogue-test-server', serverType: 'jellyfin', name: 'Fixture server',
  url: 'https://fixture.test', authToken: '', userId: 'fixture-user',
}

describe('MediaServerModal sync outcomes', () => {
  let host: HTMLDivElement
  let root: Root
  const toast = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    toast.mockClear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const renderModal = async (open: boolean, onServerUpdated?: () => void) => {
    await act(async () => {
      root.render(
        <ToastContext.Provider value={toast}>
          <MediaServerModal open={open} onClose={() => undefined} onServerUpdated={onServerUpdated} />
        </ToastContext.Provider>,
      )
    })
  }
  const mount = async (config: MediaServerConfig, onServerUpdated?: () => void) => {
    await mediaServerManager.saveServer(config)
    await renderModal(true, onServerUpdated)
  }
  const row = (name: string) => [...host.querySelectorAll<HTMLElement>('.ms-card')].find(card => card.querySelector('strong')?.textContent === name)!
  const rowSync = (name: string) => [...row(name).querySelectorAll<HTMLButtonElement>('button')].find(b => /^Sync(?:ing\.\.\.)?$/.test(b.textContent?.trim() ?? ''))!
  const response = (body: unknown, status = 200) => ({ok:status===200,status,json:async()=>body}) as Response
  const deferred = () => {
    let resolve!: (response: Response) => void
    const promise = new Promise<Response>(r=>{resolve=r})
    return {promise,resolve}
  }
  const filmLibrary = { id:'films', name:'Fixture films',kind:'movies' as const }
  const generic = 'Could not sync media-server libraries. Check the connection and retry Sync in Sources.'


  const sync = async () => {
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Sync')!
    await act(async () => button.click())
  }

  it('keeps different server rows busy independently and blocks duplicate row syncs', async () => {
    const a=deferred(), b=deferred(), updated=vi.fn()
    const fetcher=vi.fn((url: string)=>url.includes('a.fixture.test')?a.promise:b.promise)
    vi.stubGlobal('fetch',fetcher)
    await mediaServerManager.saveServer({...server,id:'second-test-server',name:'Second fixture',url:'https://b.fixture.test',libraries:[filmLibrary]})
    await mount({...server,url:'https://a.fixture.test',libraries:[filmLibrary]},updated)
    await act(async()=>rowSync(server.name).click())
    await act(async()=>rowSync('Second fixture').click())
    expect(rowSync(server.name).disabled).toBe(true)
    expect(rowSync('Second fixture').disabled).toBe(true)
    await act(async()=>rowSync(server.name).click())
    expect(fetcher).toHaveBeenCalledTimes(2)
    await act(async()=>a.resolve(response({Items:[]})))
    expect(rowSync(server.name).disabled).toBe(false)
    expect(rowSync('Second fixture').disabled).toBe(true)
    await act(async()=>b.resolve(response({Items:[]})))
    expect(rowSync('Second fixture').disabled).toBe(false)
    expect(updated).toHaveBeenCalledTimes(2)
  })

  it('retires old modal feedback after close/reopen but refreshes actual cache and busy state', async () => {
    const request=deferred(), updated=vi.fn(), fetcher=vi.fn(()=>request.promise)
    vi.stubGlobal('fetch',fetcher)
    await mount({...server,libraries:[filmLibrary]},updated)
    await sync()
    await renderModal(false,updated)
    await renderModal(true,updated)
    expect(rowSync(server.name).disabled).toBe(true)
    await act(async()=>rowSync(server.name).click())
    expect(fetcher).toHaveBeenCalledTimes(1)
    toast.mockClear()
    await act(async()=>request.resolve(response({Items:[{Id:'finished',Name:'Finished',Type:'Movie'}]})))
    expect(toast).not.toHaveBeenCalled()
    expect(updated).toHaveBeenCalledTimes(1)
    expect(rowSync(server.name).disabled).toBe(false)
    expect(row(server.name).textContent).toContain('1 cached video item')
  })

  it('suppresses obsolete sync feedback and clears ownership after source removal', async () => {
    const request=deferred(), updated=vi.fn()
    vi.stubGlobal('fetch',vi.fn(()=>request.promise))
    await mount({...server,libraries:[filmLibrary]},updated)
    await sync()
    const remove=[...row(server.name).querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Remove')!
    await act(async()=>remove.click())
    expect(row(server.name)).toBeUndefined()
    toast.mockClear()
    await act(async()=>request.resolve(response({Items:[{Id:'obsolete',Name:'Obsolete',Type:'Movie'}]})))
    expect(toast).not.toHaveBeenCalled()
    expect(updated).toHaveBeenCalledTimes(2)
    expect(mediaServerManager.getCachedItems(server.id)).toEqual([])
  })

  it('cleans up a stale operation after same-id source reconfiguration without hiding the next real sync', async () => {
    const request=deferred(), updated=vi.fn(), fetcher=vi.fn().mockReturnValueOnce(request.promise)
      .mockResolvedValueOnce(response({Items:[{Id:'films',Name:'Fresh films',CollectionType:'movies'}]}))
      .mockResolvedValueOnce(response({Items:[{Id:'fresh',Name:'Fresh',Type:'Movie'}]}))
    vi.stubGlobal('fetch',fetcher)
    await mount({...server,libraries:[filmLibrary]},updated)
    await sync()
    await mediaServerManager.saveServer({...server,url:'https://new.fixture.test',libraries:[filmLibrary]})
    toast.mockClear()
    await act(async()=>request.resolve(response({Items:[{Id:'old',Name:'Old',Type:'Movie'}]})))
    expect(toast).not.toHaveBeenCalled()
    expect(rowSync(server.name).disabled).toBe(false)
    expect(row(server.name).textContent).toContain('https://new.fixture.test')
    await sync()
    expect(mediaServerManager.getCachedItems(server.id).map(x=>x.id)).toEqual(['fresh'])
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Synced 1 video item'))
    expect(updated).toHaveBeenCalledTimes(2)
  })

  it('does not expose arbitrary provider exception text on manual sync', async () => {
    vi.stubGlobal('fetch',vi.fn().mockRejectedValueOnce(new Error('https://fixture.invalid/?token=synthetic-secret')))
    await mount(server)
    toast.mockClear()
    await sync()
    expect(toast).toHaveBeenCalledWith(generic)
    expect(JSON.stringify(toast.mock.calls)).not.toMatch(/fixture\.invalid|synthetic-secret/)
  })

  it.each([401,403])('preserves bounded recovery feedback for HTTP %s', async status=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(response({},status)))
    await mount(server)
    toast.mockClear()
    await sync()
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(status===401?'Sign in again':'Check permissions'))
  })

  it('reports a real partial auto-save sync and preserves the successfully cached source', async () => {
    const libraries={Items:[{Id:'films-a',Name:'Films A',CollectionType:'movies'},{Id:'films-b',Name:'Films B',CollectionType:'movies'}]}
    const fetcher=vi.fn()
      .mockResolvedValueOnce(response({ServerName:'Auto fixture',Version:'10'}))
      .mockResolvedValueOnce(response({Id:'user-a'}))
      .mockResolvedValueOnce(response(libraries))
      .mockResolvedValueOnce(response(libraries))
      .mockResolvedValueOnce(response({Items:[{Id:'successful',Name:'Successful',Type:'Movie'}]}))
      .mockRejectedValueOnce(new Error('untrusted https://fixture.invalid/?token=synthetic-secret'))
    vi.stubGlobal('fetch',fetcher)
    const updated=vi.fn()
    await renderModal(true,updated)
    const input=(id:string,value:string)=>{
      const el=host.querySelector<HTMLInputElement>('#'+id)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
    await act(async()=>{input('ms-server-url','https://auto.fixture.test');input('ms-api-token','authored-token')})
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
    await act(async()=>button('Test Connection').click())
    expect(button('Save and Sync Libraries').disabled).toBe(false)
    toast.mockClear()
    await act(async()=>button('Save and Sync Libraries').click())
    const saved=mediaServerManager.loadServers().find(s=>s.name==='Auto fixture')!
    expect(saved.authToken).toBe('')
    expect(saved.sessionOnlyConnection).toBe(true)
    expect(mediaServerManager.getCachedItems(saved.id).map(x=>x.id)).toEqual(['successful'])
    expect(row('Auto fixture').textContent).toContain('No complete video sync recorded · 1 cached video item')
    await renderModal(false,updated)
    await renderModal(true,updated)
    expect(row('Auto fixture').textContent).toContain('No complete video sync recorded · 1 cached video item')
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Could not sync 1 of 2 media libraries'))
    expect(JSON.stringify(toast.mock.calls)).not.toMatch(/synthetic-secret|authored-token/)
    expect(updated).toHaveBeenCalledTimes(2)
  })

  it('cannot auto-sync a successor inserted by a reentrant parent refresh after saving', async()=>{
    const libraries={Items:[{Id:'films-a',Name:'Films A',CollectionType:'movies'}]}
    const fetcher=vi.fn()
      .mockResolvedValueOnce(response({ServerName:'Auto fixture',Version:'10'}))
      .mockResolvedValueOnce(response({Id:'user-a'}))
      .mockResolvedValueOnce(response(libraries))
      .mockResolvedValueOnce(response(libraries))
      .mockResolvedValueOnce(response({Items:[{Id:'unowned',Name:'Wrong owner',Type:'Movie'}]}))
    vi.stubGlobal('fetch',fetcher)
    let refreshed=false
    const updated=vi.fn(()=>{
      if(refreshed)return
      refreshed=true
      const rows=JSON.parse(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!)
      rows[0].url='https://successor.fixture.test'
      localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify(rows))
    })
    await renderModal(true,updated)
    const input=(id:string,value:string)=>{
      const el=host.querySelector<HTMLInputElement>('#'+id)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
    await act(async()=>{input('ms-server-url','https://auto.fixture.test');input('ms-api-token','authored-token')})
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
    await act(async()=>button('Test Connection').click())
    expect(button('Save and Sync Libraries').disabled).toBe(false)
    toast.mockClear()
    await act(async()=>button('Save and Sync Libraries').click())
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBeNull()
    expect(toast).not.toHaveBeenCalledWith(expect.stringMatching(/^Synced/))
    expect(mediaServerManager.loadServers()[0]?.url).toBe('https://successor.fixture.test')
  })

  it('does not sync a different source substituted after the displayed manual row rendered', async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(response({Items:[{Id:'unowned',Name:'Wrong owner',Type:'Movie'}]}))
    vi.stubGlobal('fetch',fetcher)
    await mount({...server,libraries:[filmLibrary]})
    const rows=JSON.parse(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!)
    rows[0].url='https://successor.fixture.test'
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify(rows))
    toast.mockClear()
    await sync()
    expect(fetcher).not.toHaveBeenCalled()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBeNull()
    expect(toast).not.toHaveBeenCalled()
  })

  it('does not admit a displayed-row sync from a retired A-to-B-to-A library scope', async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(response({Items:[{Id:'unowned',Name:'Old intent',Type:'Movie'}]}))
    vi.stubGlobal('fetch',fetcher)
    await mount({...server,libraries:[filmLibrary]})
    await mediaServerManager.updateServerSettings(server.id,{libraries:[{...filmLibrary,enabled:false}]})
    await mediaServerManager.updateServerSettings(server.id,{libraries:[filmLibrary]})
    toast.mockClear()
    await sync()
    expect(fetcher).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    expect(rowSync(server.name).disabled).toBe(false)
  })

  it.each([401,403,0])('uses safe auto-save sync recovery for HTTP %s or untyped transport error', async status=>{
    const libraries={Items:[{Id:'films-a',Name:'Films A',CollectionType:'movies'}]}
    const fetcher=vi.fn()
      .mockResolvedValueOnce(response({ServerName:'Auto fixture',Version:'10'}))
      .mockResolvedValueOnce(response({Id:'user-b'}))
      .mockResolvedValueOnce(response(libraries))
    if (status) fetcher.mockResolvedValueOnce(response({},status))
    else fetcher.mockRejectedValueOnce(new Error('https://fixture.invalid/?token=synthetic-secret'))
    vi.stubGlobal('fetch',fetcher)
    const updated=vi.fn()
    await renderModal(true,updated)
    const input=(id:string,value:string)=>{
      const el=host.querySelector<HTMLInputElement>('#'+id)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
    await act(async()=>{input('ms-server-url','https://auto-b.fixture.test');input('ms-api-token','authored-token')})
    const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
    await act(async()=>button('Test Connection').click())
    expect(button('Save and Sync Libraries').disabled).toBe(false)
    toast.mockClear()
    await act(async()=>button('Save and Sync Libraries').click())
    expect(mediaServerManager.loadServers().some(s=>s.name==='Auto fixture')).toBe(true)
    expect(toast).toHaveBeenCalledWith(status===401?expect.stringContaining('Sign in again'):status===403?expect.stringContaining('Check permissions'):generic)
    expect(JSON.stringify(toast.mock.calls)).not.toMatch(/fixture\.invalid|synthetic-secret|authored-token/)
    expect(updated).toHaveBeenCalledTimes(2)
  })

  it.each(['replacement','scope-aba'] as const)('bulk sync captures every original source before awaiting the first provider (%s)', async change=>{
    const request=deferred(), fetcher=vi.fn().mockReturnValueOnce(request.promise)
      .mockResolvedValueOnce(response({Items:[{Id:'wrong',Name:'Wrong successor',Type:'Movie'}]}))
    vi.stubGlobal('fetch',fetcher)
    await mediaServerManager.saveServer({...server,libraries:[filmLibrary]})
    await mediaServerManager.saveServer({...server,id:'bulk-second',name:'Second bulk',url:'https://bulk-second.fixture.test',libraries:[filmLibrary]})
    function BulkFixture() {
      const {syncAll,isLoading}=useMediaServers()
      return <button disabled={isLoading} onClick={()=>void syncAll()}>Sync all</button>
    }
    await act(async()=>root.render(<BulkFixture/>))
    const click=host.querySelector<HTMLButtonElement>('button')!
    await act(async()=>click.click())
    expect(fetcher).toHaveBeenCalledTimes(1)
    if(change==='replacement') {
      const rows=JSON.parse(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!)
      rows.find((entry:MediaServerConfig)=>entry.id==='bulk-second').url='https://successor.fixture.test'
      localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify(rows))
    } else {
      await mediaServerManager.updateServerSettings('bulk-second',{libraries:[{...filmLibrary,enabled:false}]})
      await mediaServerManager.updateServerSettings('bulk-second',{libraries:[filmLibrary]})
    }
    await act(async()=>request.resolve(response({Items:[{Id:'first',Name:'First',Type:'Movie'}]})))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(mediaServerManager.getCachedItems(server.id).map(x=>x.id)).toEqual(['first'])
    expect(mediaServerManager.getCachedItems('bulk-second')).toEqual([])
    expect(click.disabled).toBe(false)
  })

  it('reports a skipped music-only sync and suppresses a misleading legacy timestamp', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ Items: [{ Id: 'music', Name: 'Fixture Music', CollectionType: 'music' }] }),
    }))
    await mount({
      ...server,
      lastConnected: '2026-01-01T00:00:00.000Z',
      libraries: [{ id: 'music', name: 'Fixture Music', kind: 'music' }],
    })

    await sync()

    expect(host.textContent).toContain('No movie or series libraries found')
    expect(host.textContent).not.toContain('Last successful video sync')
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Sync skipped.'))
    expect(toast).not.toHaveBeenCalledWith(expect.stringMatching(/^Synced/))
  })

  it('treats a video library that returned zero items as a real sync', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ Items: [] }) }))
    await mount({ ...server, libraries: [{ id: 'films', name: 'Fixture Films', kind: 'movies' }] })

    await sync()

    expect(host.textContent).toContain('Last successful video sync')
    expect(host.textContent).toContain('0 cached video items')
    expect(toast).toHaveBeenCalledWith('Video libraries synced. No films or series were found.')
  })

  it('shows unreadable cached catalogue as unavailable instead of an empty library', async () => {
    await mount({ ...server, libraries: [filmLibrary] })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, '{ malformed cached data')
    await renderModal(false)
    await renderModal(true)
    expect(row(server.name).textContent).toContain('Cached catalogue unavailable')
    expect(row(server.name).textContent).not.toContain('0 cached video items')
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe('{ malformed cached data')
  })
})
