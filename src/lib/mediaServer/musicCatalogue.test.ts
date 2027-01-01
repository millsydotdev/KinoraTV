// @vitest-environment happy-dom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {JellyfinAdapter} from './jellyfin'
import {EmbyAdapter} from './emby'
import {PlexAdapter} from './plex'
import {MediaServerManager,MEDIA_SERVER_ITEMS_STORAGE_KEY,MEDIA_SERVERS_STORAGE_KEY} from './manager'
import {
  makeMediaServerMusicStreamRef,
  mediaServerMusicAudioTrack,
  parseMediaServerMusicStreamRef,
  resolveMediaServerSmartMusic,
  readMusicTrack,
} from './musicCatalogue'
import type {MediaServerConfig,MediaServerType} from './types'

const base='https://media.example.invalid'
const auth='authored-fixture-token'
const musicLibrary={id:'music-lib',name:'Fixture music',kind:'music',enabled:true} as const
const track=(type:MediaServerType,id:string)=>type==='plex'
  ?{type:'track',ratingKey:id,title:'Authored '+id,grandparentTitle:'Fixture artist',parentTitle:'Fixture album',duration:1250,index:1,parentIndex:2,
    Media:[{Part:[{key:'/foreign/'+auth}]}],thumb:'/foreign/'+auth}
  :{Type:'Audio',MediaType:'Audio',Id:id,Name:'Authored '+id,Artists:['Fixture artist'],Album:'Fixture album',RunTimeTicks:12500000,IndexNumber:1,ParentIndexNumber:2,
    Path:'/private/'+auth,MediaSources:[{Path:'https://foreign.example.invalid/'+auth}],ImageTags:{Primary:auth}}
const page=(type:MediaServerType,rows:unknown[],offset:number,total:number)=>new Response(JSON.stringify(type==='plex'
  ?{MediaContainer:{Metadata:rows,offset,size:rows.length,totalSize:total}}
  :{Items:rows,StartIndex:offset,TotalRecordCount:total}),{status:200})
const adapter=(type:MediaServerType)=>type==='jellyfin'?new JellyfinAdapter({url:base,authToken:auth,userId:'fixture-user'})
  :type==='emby'?new EmbyAdapter({url:base,authToken:auth,userId:'fixture-user'})
  :new PlexAdapter({url:base,authToken:auth})
const config=(id:string,token=auth):MediaServerConfig=>({id,name:'Fixture '+id,serverType:'jellyfin',url:base,authToken:token,userId:'fixture-user',
  libraries:[{...musicLibrary}]})

beforeEach(()=>localStorage.clear())
afterEach(()=>vi.unstubAllGlobals())

describe('owned media-server music metadata is separate from video and transport',()=>{
  it('evaluates a device-local smart rule only against the exact server and library catalogue',()=>{
    const source=(id:string,artist:string,album:string,trackNumber:number,discNumber:number)=>readMusicTrack({
      Type:'Audio',MediaType:'Audio',Id:id,Name:'Track '+id,Artists:[artist],Album:album,IndexNumber:trackNumber,ParentIndexNumber:discNumber,
    },'jellyfin','source-a',musicLibrary.id)
    const catalogue={serverId:'source-a',serverType:'jellyfin' as const,libraryId:musicLibrary.id,catalogueGeneration:'generation-1',tracks:[
      source('disc-2','Fixture Artist','Night Set',1,2),source('disc-1-2','Fixture Artist','Night Set',2,1),
      source('disc-1-1','Fixture Artist','Night Set',1,1),source('sibling','Other Artist','Other Album',1,1),
    ]}
    expect(resolveMediaServerSmartMusic({name:'Set',field:'artist',query:' fixture artist ',sort:'album'},catalogue))
      .toMatchObject({count:3,tracks:[{id:'disc-1-1'},{id:'disc-1-2'},{id:'disc-2'}]})
    expect(resolveMediaServerSmartMusic({name:'Other',field:'any',query:'other',sort:'title'},catalogue))
      .toMatchObject({count:1,tracks:[{id:'sibling'}]})
    const crossed={...catalogue,tracks:[...catalogue.tracks,{...catalogue.tracks[0]!,serverId:'source-b'}]}
    expect(()=>resolveMediaServerSmartMusic({name:'Set',field:'any',query:'track',sort:'title'},crossed))
      .toThrow('Invalid current media-server music catalogue.')
  })

  it('reports every smart-rule match while limiting the selectable server queue to 500 tracks',()=>{
    const tracks=Array.from({length:505},(_,index)=>readMusicTrack({
      Type:'Audio',MediaType:'Audio',Id:`cap-${String(index).padStart(3,'0')}`,Name:`Owned ${String(index).padStart(3,'0')}`,
      Artists:['Fixture Artist'],Album:'Cap Set',IndexNumber:index+1,
    },'jellyfin','source-a',musicLibrary.id))
    const result=resolveMediaServerSmartMusic({name:'All owned',field:'artist',query:'Fixture Artist',sort:'title'},
      {serverId:'source-a',serverType:'jellyfin',libraryId:musicLibrary.id,catalogueGeneration:'generation-cap',tracks})
    expect(result.count).toBe(505)
    expect(result.tracks).toHaveLength(500)
    expect(result.tracks[0]?.id).toBe('cap-000')
    expect(result.tracks.at(-1)?.id).toBe('cap-499')
  })

  it.each(['jellyfin','emby','plex'] as const)('%s adapter output can feed the exact-owner local smart-rule contract',async type=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(page(type,[track(type,'rule-'+type)],0,1)))
    const tracks=await adapter(type).getMusicTracks(musicLibrary.id,'source-a',()=>true)
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({serverId:'source-a',serverType:type,libraryId:musicLibrary.id})
    expect(resolveMediaServerSmartMusic({name:'Owned',field:'any',query:'authored',sort:'title'},
      {serverId:'source-a',serverType:type,libraryId:musicLibrary.id,catalogueGeneration:'adapter-test',tracks}))
      .toMatchObject({count:1,tracks:[{id:'rule-'+type,serverType:type}]})
  })

  it.each(['jellyfin','emby','plex'] as const)('%s walks a complete exact track query and drops transport/path/credential fields',async type=>{
    const fetch=vi.fn().mockResolvedValueOnce(page(type,Array.from({length:200},(_,i)=>track(type,'track-'+i)),0,201))
      .mockResolvedValueOnce(page(type,[track(type,'last')],200,201))
    vi.stubGlobal('fetch',fetch)
    const tracks=await adapter(type).getMusicTracks(musicLibrary.id,'source-a',()=>true)
    expect(tracks).toHaveLength(201)
    expect(tracks.at(-1)).toEqual({id:'last',serverId:'source-a',serverType:type,libraryId:musicLibrary.id,
      title:'Authored last',artist:'Fixture artist',album:'Fixture album',durationMs:1250,trackNumber:1,discNumber:2})
    expect(Object.isFrozen(tracks)).toBe(true)
    expect(Object.isFrozen(tracks[0])).toBe(true)
    expect(JSON.stringify(tracks)).not.toContain(auth)
    expect(JSON.stringify(tracks)).not.toContain('https://')
    expect(fetch).toHaveBeenCalledTimes(2)
    for(const [index,[url,options]] of fetch.mock.calls.entries()){
      const request=new URL(String(url))
      expect(request.origin).toBe(base)
      expect(request.search).not.toContain(auth)
      expect(options.redirect).toBe('error')
      if(type==='plex'){
        expect(request.pathname).toBe('/library/sections/music-lib/all')
        expect(request.searchParams.get('type')).toBe('10')
        expect(request.searchParams.get('X-Plex-Container-Start')).toBe(String(index*200))
        expect(request.searchParams.get('X-Plex-Container-Size')).toBe('200')
        expect(options.headers['X-Plex-Token']).toBe(auth)
      }else{
        expect(request.pathname).toBe(type==='jellyfin'?'/Items':'/Users/fixture-user/Items')
        if(type==='jellyfin')expect(request.searchParams.get('UserId')).toBe('fixture-user')
        expect(request.searchParams.get('ParentId')).toBe(musicLibrary.id)
        expect(request.searchParams.get('IncludeItemTypes')).toBe('Audio')
        expect(request.searchParams.get('Recursive')).toBe('true')
        expect(request.searchParams.get('StartIndex')).toBe(String(index*200))
        expect(request.searchParams.get('Limit')).toBe('200')
        expect(request.searchParams.get('EnableTotalRecordCount')).toBe('true')
        expect(JSON.stringify(options.headers)).toContain(auth)
      }
    }
  })
  it.each(['jellyfin','emby','plex'] as const)('%s refuses nontracks, missing totals and duplicate page identity instead of publishing partial rows',async type=>{
    const fetch=vi.fn()
    vi.stubGlobal('fetch',fetch)
    const request=()=>adapter(type).getMusicTracks(musicLibrary.id,'source-a',()=>true)
    fetch.mockResolvedValueOnce(page(type,[type==='plex'?{type:'album',ratingKey:'album',title:'Album'}:{Type:'MusicAlbum',Id:'album',Name:'Album'}],0,1))
    await expect(request()).rejects.toThrow(/invalid music catalogue/)
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(type==='plex'?{MediaContainer:{Metadata:[track(type,'a')],size:1}}:{Items:[track(type,'a')]})))
    await expect(request()).rejects.toThrow(/invalid music catalogue/)
    fetch.mockResolvedValueOnce(page(type,[track(type,'a')],0,2)).mockResolvedValueOnce(page(type,[track(type,'a')],1,2))
    await expect(request()).rejects.toThrow(/invalid music catalogue/)
    fetch.mockResolvedValueOnce(page(type,[track(type,'a')],0,2)).mockResolvedValueOnce(page(type,[track(type,'b')],1,3))
    await expect(request()).rejects.toThrow(/invalid music catalogue/)
    fetch.mockResolvedValueOnce(new Response(auth,{status:403}))
    await expect(request()).rejects.toThrow(/library access denied/)
    fetch.mockResolvedValueOnce(page(type,[],0,0))
    expect(await request()).toEqual([])
  })
  it('rejects invalid IDs or malformed metadata; never guesses an audio row from a video or artist',()=>{
    for(const id of ['..','foreign/path','a?token='+auth,'a#b','', 'a\n']){
      expect(()=>readMusicTrack(track('jellyfin',id),'jellyfin','source-a',musicLibrary.id)).toThrow(/invalid music catalogue/)
    }
    expect(()=>readMusicTrack({...track('emby','a'),Artists:[{Name:'malformed'}]},'emby','source-a',musicLibrary.id)).toThrow(/invalid music catalogue/)
    expect(()=>readMusicTrack({...track('plex','a'),duration:-1},'plex','source-a',musicLibrary.id)).toThrow(/invalid music catalogue/)
    expect(readMusicTrack({type:'track',ratingKey:12,title:'Known'},'plex','source-a',musicLibrary.id)).toMatchObject({id:'12',artist:null,album:null,durationMs:null})
  })

  it('keeps same raw track IDs on two sources separate; re-read, disable and forged receipts cannot authorize another catalogue',async()=>{
    const manager=new MediaServerManager()
    await manager.saveServer(config('source-a','fixture-a'))
    await manager.saveServer(config('source-b','fixture-b'))
    const previousVideo=JSON.stringify({'unrelated-source':[]})
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,previousVideo)
    const previousServers=localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
    const fetch=vi.fn().mockImplementation(async()=>page('jellyfin',[track('jellyfin','same')],0,1))
    vi.stubGlobal('fetch',fetch)
    const a=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const b=await manager.readMusicLibraryCatalogue('source-b',musicLibrary.id)
    expect(a.tracks[0]?.id).toBe(b.tracks[0]?.id)
    expect(a.tracks[0]?.serverId).toBe('source-a')
    expect(b.tracks[0]?.serverId).toBe('source-b')
    expect(JSON.stringify(fetch.mock.calls[0]?.[1].headers)).toContain('fixture-a')
    expect(JSON.stringify(fetch.mock.calls[1]?.[1].headers)).toContain('fixture-b')
    expect(manager.isMusicCatalogueCurrent(a)).toBe(true)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(true)
    expect(manager.isMusicCatalogueCurrent({...a})).toBe(false)
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(previousVideo)
    expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).toBe(previousServers)
    const newer=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    expect(manager.isMusicCatalogueCurrent(a)).toBe(false)
    expect(manager.isMusicCatalogueCurrent(newer)).toBe(true)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(true)
    await manager.updateServerSettings('source-a',{libraries:[{...musicLibrary,enabled:false}]})
    expect(manager.isMusicCatalogueCurrent(newer)).toBe(false)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(true)
    const calls=fetch.mock.calls.length
    await expect(manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)).rejects.toThrow(/enable the exact music library/)
    await expect(manager.readMusicLibraryCatalogue('source-b','foreign-library')).rejects.toThrow(/enable the exact music library/)
    expect(fetch).toHaveBeenCalledTimes(calls)
  })


  it('permanently retires prior and held music receipts across actual library discovery A→missing→A',async()=>{
    const manager=new MediaServerManager()
    await manager.saveServer(config('source-a','fixture-a'))
    await manager.saveServer(config('source-b','fixture-b'))
    const libraries=(items:unknown[])=>new Response(JSON.stringify({Items:items}))
    const original={Id:musicLibrary.id,Name:musicLibrary.name,CollectionType:'music'}
    const fetch=vi.fn()
      .mockResolvedValueOnce(page('jellyfin',[track('jellyfin','a')],0,1))
      .mockResolvedValueOnce(page('jellyfin',[track('jellyfin','b')],0,1))
      .mockResolvedValueOnce(libraries([]))
      .mockResolvedValueOnce(libraries([original]))
    vi.stubGlobal('fetch',fetch)
    const a=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const b=await manager.readMusicLibraryCatalogue('source-b',musicLibrary.id)
    expect(manager.isMusicCatalogueCurrent(a)).toBe(true)
    await manager.discoverLibraries('source-a')
    expect(manager.isMusicCatalogueCurrent(a)).toBe(false)
    await manager.discoverLibraries('source-a')
    expect(manager.loadServers().find(row=>row.id==='source-a')?.libraries).toEqual([musicLibrary])
    expect(manager.isMusicCatalogueCurrent(a)).toBe(false)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(true)

    let release!:(response:Response)=>void
    let started!:()=>void
    const response=new Promise<Response>(resolve=>{release=resolve})
    const requestStarted=new Promise<void>(resolve=>{started=resolve})
    fetch.mockImplementationOnce(()=>{started();return response})
      .mockResolvedValueOnce(libraries([])).mockResolvedValueOnce(libraries([original]))
    const pending=manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const refused=expect(pending).rejects.toThrow(/Music source changed/)
    await requestStarted
    await manager.discoverLibraries('source-a')
    await manager.discoverLibraries('source-a')
    release(page('jellyfin',[track('jellyfin','retired')],0,2))
    await refused
    expect(fetch).toHaveBeenCalledTimes(7)
    expect(manager.isMusicCatalogueCurrent(a)).toBe(false)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(true)
    fetch.mockResolvedValueOnce(page('jellyfin',[track('jellyfin','fresh')],0,1))
    const fresh=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    expect(manager.isMusicCatalogueCurrent(fresh)).toBe(true)
  })

  it('retains prior durable source bytes but retires music authority when discovery readback is refused',async()=>{
    const manager=new MediaServerManager()
    await manager.saveServer(config('source-a'))
    const fetch=vi.fn().mockResolvedValueOnce(page('jellyfin',[track('jellyfin','a')],0,1))
      .mockResolvedValueOnce(new Response(JSON.stringify({Items:[]})))
    vi.stubGlobal('fetch',fetch)
    const previous=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const before=localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
    const set=localStorage.setItem.bind(localStorage)
    const deny=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
      if(key===MEDIA_SERVERS_STORAGE_KEY)return
      set(key,value)
    })
    try{await expect(manager.discoverLibraries('source-a')).rejects.toThrow(/Could not save updated media server catalogue details/)}
    finally{deny.mockRestore()}
    expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).toBe(before)
    expect(manager.isMusicCatalogueCurrent(previous)).toBe(false)
  })


  it('retires all source music receipts on explicit authentication refusal, only the requested library on permission refusal',async()=>{
    const manager=new MediaServerManager()
    await manager.saveServer({...config('source-a'),libraries:[{...musicLibrary},{...musicLibrary,id:'other-music'}]})
    const fetch=vi.fn().mockResolvedValueOnce(page('jellyfin',[track('jellyfin','a')],0,1))
      .mockResolvedValueOnce(page('jellyfin',[track('jellyfin','b')],0,1))
      .mockResolvedValueOnce(new Response(auth,{status:403}))
      .mockResolvedValueOnce(new Response(auth,{status:401}))
    vi.stubGlobal('fetch',fetch)
    const a=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const b=await manager.readMusicLibraryCatalogue('source-a','other-music')
    await expect(manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)).rejects.toThrow(/library access denied/)
    expect(manager.isMusicCatalogueCurrent(a)).toBe(false)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(true)
    await expect(manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)).rejects.toThrow(/sign-in required/)
    expect(manager.isMusicCatalogueCurrent(b)).toBe(false)
    expect(manager.getCatalogueAccessIssue('source-a')).toBeNull()
  })


  it.each(['discover','video-discovery','video-items'] as const)('%s current source authentication refusal retires music authority without changing existing video status policy',async route=>{
    const manager=new MediaServerManager()
    const selected=config('source-a')
    if(route==='video-items')selected.libraries=[...selected.libraries!,{id:'films',name:'Films',kind:'movies',enabled:true}]
    await manager.saveServer(selected)
    const fetch=vi.fn().mockResolvedValueOnce(page('jellyfin',[track('jellyfin','a')],0,1))
      .mockResolvedValueOnce(new Response(auth,{status:401}))
    vi.stubGlobal('fetch',fetch)
    const receipt=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const before=localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
    const operation=route==='discover'?manager.discoverLibraries('source-a'):manager.syncServer('source-a')
    await expect(operation).rejects.toThrow(/sign-in required/)
    expect(manager.isMusicCatalogueCurrent(receipt)).toBe(false)
    expect(manager.getCatalogueAccessIssue('source-a')).toBe(route==='discover'?null:401)
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(before)
  })

  it('current discovery 401 retires held other-library read; stale discovery 401 cannot retire newer successful receipt',async()=>{
    const manager=new MediaServerManager()
    await manager.saveServer({...config('source-a'),libraries:[{...musicLibrary},{...musicLibrary,id:'other-music'}]})
    const fetch=vi.fn()
    vi.stubGlobal('fetch',fetch)
    let releaseMusic!:(response:Response)=>void
    let startedMusic!:()=>void
    const musicResponse=new Promise<Response>(resolve=>{releaseMusic=resolve})
    const musicStarted=new Promise<void>(resolve=>{startedMusic=resolve})
    fetch.mockImplementationOnce(()=>{startedMusic();return musicResponse})
      .mockResolvedValueOnce(new Response(auth,{status:401}))
    const heldMusic=manager.readMusicLibraryCatalogue('source-a','other-music')
    const retired=expect(heldMusic).rejects.toThrow(/Music source changed/)
    await musicStarted
    await expect(manager.discoverLibraries('source-a')).rejects.toThrow(/sign-in required/)
    releaseMusic(page('jellyfin',[track('jellyfin','retired')],0,2))
    await retired
    expect(fetch).toHaveBeenCalledTimes(2)

    let releaseDiscovery!:(response:Response)=>void
    let startedDiscovery!:()=>void
    const discoveryResponse=new Promise<Response>(resolve=>{releaseDiscovery=resolve})
    const discoveryStarted=new Promise<void>(resolve=>{startedDiscovery=resolve})
    const libraries=[{Id:musicLibrary.id,Name:musicLibrary.name,CollectionType:'music'},
      {Id:'other-music',Name:musicLibrary.name,CollectionType:'music'}]
    fetch.mockImplementationOnce(()=>{startedDiscovery();return discoveryResponse})
      .mockResolvedValueOnce(new Response(JSON.stringify({Items:libraries})))
      .mockResolvedValueOnce(page('jellyfin',[track('jellyfin','fresh')],0,1))
    const heldDiscovery=manager.discoverLibraries('source-a')
    const stale=expect(heldDiscovery).rejects.toThrow(/sign-in required/)
    await discoveryStarted
    await manager.discoverLibraries('source-a')
    const fresh=await manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    releaseDiscovery(new Response(auth,{status:401}))
    await stale
    expect(manager.isMusicCatalogueCurrent(fresh)).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(5)
  })

  it('does not admit the held response of a removed source or request its next page',async()=>{
    const manager=new MediaServerManager()
    await manager.saveServer(config('source-a'))
    let release!:(response:Response)=>void
    let started!:()=>void
    const response=new Promise<Response>(resolve=>{release=resolve})
    const requestStarted=new Promise<void>(resolve=>{started=resolve})
    const fetch=vi.fn().mockImplementation(()=>{started();return response})
    vi.stubGlobal('fetch',fetch)
    const pending=manager.readMusicLibraryCatalogue('source-a',musicLibrary.id)
    const refused=expect(pending).rejects.toThrow(/Music source changed/)
    await requestStarted
    await manager.removeServer('source-a')
    release(page('jellyfin',[track('jellyfin','retired')],0,2))
    await refused
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(manager.getCachedItems()).toEqual([])
  })

  it('retires a held Plex resolution across a disabled and re-enabled library without blocking fresh playback', async () => {
    const manager = new MediaServerManager()
    await manager.saveServer({ ...config('source-plex'), serverType: 'plex' })
    let release!: (response: Response) => void
    const response = new Promise<Response>(resolve => { release = resolve })
    const reply = () => page('plex', [{
      type: 'track', ratingKey: 'track-9', Media: [{ Part: [{ key: '/library/parts/9/file.flac' }] }],
    }], 0, 1)
    const fetch = vi.fn().mockReturnValueOnce(response).mockImplementationOnce(async () => reply())
    vi.stubGlobal('fetch', fetch)
    const play = () => manager.resolveMusicTrackStream('source-plex', musicLibrary.id, 'track-9')
    const pending = play()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    await manager.updateServerSettings('source-plex', { libraries: [{ ...musicLibrary, enabled: false }] })
    await manager.updateServerSettings('source-plex', { libraries: [musicLibrary] })
    release(reply())
    await expect(pending).rejects.toThrow('Music source changed before playback was ready.')
    await expect(play()).resolves.toMatchObject({ direct: true })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('builds credential-free stream refs and resolves Jellyfin, Emby and Plex audio streams under owner checks', async () => {
    const audio = mediaServerMusicAudioTrack({
      serverId: 'source-a',
      serverType: 'plex',
      libraryId: musicLibrary.id,
      id: 'track-9',
      title: 'Night Drive',
      artist: 'Fixture Artist',
      album: 'Fixture Album',
      durationMs: 1250,
      trackNumber: 1,
      discNumber: 1,
    })
    expect(audio.streamUrl).toBe('kinora-ms-audio://source-a/music-lib/track-9')
    expect(JSON.stringify(audio)).not.toContain(auth)
    expect(JSON.stringify(audio)).not.toContain('https://')
    expect(parseMediaServerMusicStreamRef(audio.streamUrl)).toEqual({
      serverId: 'source-a',
      libraryId: musicLibrary.id,
      trackId: 'track-9',
    })
    expect(parseMediaServerMusicStreamRef('kinora-ms-audio://../music-lib/track-9')).toBeNull()
    expect(makeMediaServerMusicStreamRef('source-a', musicLibrary.id, 'track-9')).toBe(audio.streamUrl)

    const manager = new MediaServerManager()
    await manager.saveServer(config('source-a'))
    const jfResolved = await manager.resolveMusicTrackStream('source-a', musicLibrary.id, 'track-1')
    expect(jfResolved).toEqual({
      streamUrl: `${base}/Audio/track-1/stream?static=true&api_key=${encodeURIComponent(auth)}`,
      direct: true,
    })

    await manager.saveServer({ ...config('source-emby'), serverType: 'emby' })
    const embyResolved = await manager.resolveMusicTrackStream('source-emby', musicLibrary.id, 'track-2')
    expect(embyResolved.streamUrl).toBe(`${base}/Audio/track-2/stream?static=true&api_key=${encodeURIComponent(auth)}`)

    await manager.saveServer({ ...config('source-plex'), serverType: 'plex' })
    let releasePlex!: (res: Response) => void
    let plexStarted!: () => void
    const plexPromise = new Promise<Response>(resolve => { releasePlex = resolve })
    const plexStart = new Promise<void>(resolve => { plexStarted = resolve })
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        MediaContainer: {
          Metadata: [{ type: 'track', ratingKey: 'track-9', Media: [{ Part: [{ key: '/library/parts/9/file.flac' }] }] }],
        },
      }), { status: 200 }))
      .mockImplementationOnce(() => { plexStarted(); return plexPromise })
    vi.stubGlobal('fetch', fetch)

    const plexResolved = await manager.resolveMusicTrackStream('source-plex', musicLibrary.id, 'track-9')
    expect(plexResolved.streamUrl).toBe(`${base}/library/parts/9/file.flac?X-Plex-Token=${encodeURIComponent(auth)}`)

    // Asynchronous library disable while Plex metadata is in flight must refuse stale resolution.
    const inflight = manager.resolveMusicTrackStream('source-plex', musicLibrary.id, 'track-9')
    const rejected = expect(inflight).rejects.toThrow(/Music source changed before playback was ready/)
    await plexStart
    await manager.updateServerSettings('source-plex', { libraries: [{ ...musicLibrary, enabled: false }] })
    releasePlex(new Response(JSON.stringify({
      MediaContainer: {
        Metadata: [{ type: 'track', ratingKey: 'track-9', Media: [{ Part: [{ key: '/library/parts/9/file.flac' }] }] }],
      },
    }), { status: 200 }))
    await rejected
    await expect(manager.resolveMusicTrackStream('source-plex', musicLibrary.id, 'track-9'))
      .rejects.toThrow(/Connect and enable the exact music library/)
  })
})
