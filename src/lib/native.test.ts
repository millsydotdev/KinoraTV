import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, webcrypto } from 'node:crypto'
import {
  bindRemoteMediaOwner, updateRemoteMedia, loadLocalMediaArtwork,
  loadNativePersonPortrait,setNativeMetadataPortraitConsent,type NativePersonPortraitOwner,checkLocalPathsExist, dvrGetRules, dvrGetConfig, GuideFileAdmissionRetired, IngestError, MAX_GUIDE_BYTES, fetchSourceIndex, MAX_PLAYLIST_BYTES, cancelSetupFetch, closeStream, fetchGuide, fetchPlaylist, getAppInfo, guideChannels, guideProgrammes, loadGuide, loadSources, loadSourceIndexes, openStream,
  loadCachedArtwork, clearArtworkCache, getArtworkFailure, xtreamArtworkContentId, xtreamArtworkRouteContentId, xtreamArtworkRefContentId, ownedXtreamArtworkKeyForRef, loadChannelLogo, loadProgrammeArtwork, loadProgrammeArtworkReceipt, retryProgrammeArtwork, loadXtreamArtwork, loadXtreamArtworkReceipt, retryXtreamArtwork, isTypedXtreamArtworkHandle, loadXtreamCatalogue, loadXtreamVodDetails, parseAppInfo, parseArtwork, parseChannelLogo, parseGuideAnswers, parseGuideSummary, parseOpenedStream, parsePlaylistReport, parseSavedGuide, parseSavedMapping, parseSavedSource, readGuideFile,
  readPlaylistFile, removeGuide, saveSources, saveSourceIndexes, acquireSavedSourceWriteLease, addOwnedStalkerSource, reconnectLegacyStalkerSource, refreshOwnedStalkerSource, getOwnedStalkerStatus, loadOwnedStalkerArtwork, getOwnedStalkerEpg, parseOwnedStalkerSourceReceipt, ownedStalkerStreamUrl, parseOwnedStalkerStreamUrl, ownedStalkerCatchupUrl, getLocalMediaCatalogue, loadLocalEmbeddedCover, MAX_EMBEDDED_COVER_BYTES, isNativeEmbeddedCoverOwnerId, getStorageVolumesInfo, selectLocalMediaFolder, toIngestError, parseConnectionTestResult, testSourceConnection, parseStoredPin, parseVerifyPinResult, hashParentalPin, verifyParentalPin, checkForUpdates, fetchSubtitle, downloadOpensubtitlesFile, loadXtreamSeries, saveMetadataCredentialsVault, saveTraktCredentialsVault, type MetadataCredentials, type TraktVaultCredentials, type ConnectionTestResult, type SavedGuide, type SavedMapping, type SavedSource, type SavedSourceIndex, type SavedState, type StoredPinV2, type VerifyPinResult, type UpdateCheckResult, saveLocalLibrary, deleteLocalLibrary, scanLocalLibrary
} from './native'

// `inside` undefined keeps the real isTauri() (false under Vitest); tests set it to drive the shell path.
const shell = vi.hoisted(() => ({ inside: undefined as boolean | undefined, invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tauri-apps/api/core')>()
  return { ...actual, isTauri: () => shell.inside ?? actual.isTauri(), invoke: shell.invoke }
})
beforeEach(() => {
  vi.unstubAllGlobals()
  shell.inside = undefined
  shell.invoke.mockReset()
})

it('orders remote media owner changes and requires the current native generation receipt', async () => {
  shell.inside = true
  let complete!: (generation: number) => void
  shell.invoke.mockImplementationOnce(() => new Promise<number>(resolve => { complete = resolve }))
    .mockResolvedValueOnce(8)
  const adult = bindRemoteMediaOwner('adult')
  const child = bindRemoteMediaOwner('child')
  await Promise.resolve()
  expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('update_remote_media', { update: { action: 'bind', owner: 'adult' } })
  complete(7)
  expect(await adult).toBe(7)
  expect(await child).toBe(8)
  expect(shell.invoke).toHaveBeenLastCalledWith('update_remote_media', { update: { action: 'bind', owner: 'child' } })
  shell.invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(7).mockResolvedValueOnce(8)
  expect(await updateRemoteMedia([], 7)).toBe(false)
  expect(await updateRemoteMedia([], 8)).toBe(false)
  expect(await updateRemoteMedia([], 8)).toBe(true)
  expect(shell.invoke).toHaveBeenLastCalledWith('update_remote_media', { update: { action: 'replace', generation: 8, media: [] } })
  shell.invoke.mockRejectedValueOnce(new Error('fixture unavailable'))
  expect(await bindRemoteMediaOwner('adult')).toBeNull()
  shell.invoke.mockResolvedValueOnce(true)
  expect(await bindRemoteMediaOwner('adult')).toBeNull()
  shell.invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(6).mockResolvedValueOnce(0)
  expect(await bindRemoteMediaOwner(null)).toBeNull()
  expect(await bindRemoteMediaOwner(null)).toBeNull()
  expect(await bindRemoteMediaOwner(null)).toBe(0)
  const before = shell.invoke.mock.calls.length
  expect(await updateRemoteMedia([], 0)).toBe(false)
  expect(await updateRemoteMedia([], null)).toBe(false)
  expect(shell.invoke.mock.calls).toHaveLength(before)
})

it('does not report a browser local-library save when storage rejects the write', async () => {
  const library = {
    id: 'browser-fixture', name: 'Fixture library', mediaType: 'movies' as const,
    folders: ['/fixture'], lastScannedAt: null, autoScan: false, scanIntervalHours: 24,
  }
  const setItem = vi.fn(() => { throw new Error('synthetic storage quota') })
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => '[]'), setItem })
  await expect(saveLocalLibrary(library)).rejects.toThrow('Could not save local media folder.')
  expect(setItem).toHaveBeenCalledOnce()
})

it('does not report a browser local-library delete when storage rejects the write', async () => {
  const library = {
    id: 'browser-fixture', name: 'Fixture library', mediaType: 'movies' as const,
    folders: ['/fixture'], lastScannedAt: null, autoScan: false, scanIntervalHours: 24,
  }
  const setItem = vi.fn(() => { throw new Error('synthetic storage quota') })
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => JSON.stringify([library])), setItem })
  await expect(deleteLocalLibrary(library.id)).resolves.toBe(false)
  expect(setItem).toHaveBeenCalledOnce()
})

it('does not report a browser local-media scan as a successful empty scan', async () => {
  shell.inside = false
  await expect(scanLocalLibrary('browser-fixture')).rejects.toThrow(
    'Local media scanning is only available in the native app.'
  )
  expect(shell.invoke).not.toHaveBeenCalled()
})

it('requires the actual native start-download status rather than normalizing a missing action receipt to queued', async () => {
  const { startDownload, getDownloads } = await import('./native')
  shell.inside=true
  const url='https://fixture.example/authored.mp4'
  const base={id:'native-fixture-1',url,title:'Authored fixture',kind:'movie',extension:'mp4'}
  for(const raw of [null,{},[],{...base,status:'queued',kind:undefined},{...base,status:'queued',extension:undefined},{...base,status:'queued',kind:'audio'},{...base,status:'queued',extension:'m4a'},base,{...base,status:undefined},{...base,status:null},{...base,status:0},{...base,status:''},{...base,status:'unknown'}]){
    shell.invoke.mockResolvedValueOnce(raw)
    await expect(startDownload(url,'Authored fixture','movie','mp4')).resolves.toBeNull()
  }
  for(const status of ['queued','downloading','completed','failed','cancelled','paused'] as const){
    shell.invoke.mockResolvedValueOnce({...base,status})
    await expect(startDownload(url,'Authored fixture','movie','mp4')).resolves.toMatchObject({id:base.id,url,status})
  }
  expect(shell.invoke.mock.calls.every(([name,args])=>name==='start_download'&&args.url===url&&args.artworkUrl===null)).toBe(true)
  const beforeInvalid=shell.invoke.mock.calls.length
  for(const malformed of ['. mp4','mp 4','foo/bar','a'.repeat(17)])await expect(startDownload(url,'Authored fixture','movie',malformed)).rejects.toMatchObject({code:'unsupported-stream',message:'Invalid download file extension.'})
  expect(shell.invoke.mock.calls).toHaveLength(beforeInvalid)
  shell.invoke.mockResolvedValueOnce({...base,status:'queued'})
  await expect(startDownload(url,'Authored fixture',' movie ','.MP4')).resolves.toMatchObject({id:base.id,url,kind:'movie',extension:'mp4',status:'queued'})
  expect(shell.invoke).toHaveBeenLastCalledWith('start_download',{url,title:'Authored fixture',kind:'movie',extension:'mp4',artworkUrl:null})
  // Previously persisted inventory is still normalized for reading, not an
  // acknowledgement that any new operation started.
  shell.invoke.mockResolvedValueOnce([base])
  await expect(getDownloads()).resolves.toMatchObject([{id:base.id,url,status:'queued'}])
})

it('requires unique exact raw action inventory and correlated pause/resume receipts', async()=>{
  const {getDownloads,pauseDownload,resumeDownload,startDownload}=await import('./native')
  shell.inside=true
  const row={id:'owned-transfer',url:'https://fixture.example/authored.mp4',status:'queued'}
  for(const malformed of [[{...row,status:undefined}],[{...row,status:'unknown'}],[{...row,id:''}],[row,row],[null]]){
    shell.invoke.mockResolvedValueOnce(malformed)
    await expect(getDownloads(true)).rejects.toThrow('Could not read downloads.')
  }
  shell.invoke.mockResolvedValueOnce([row])
  await expect(getDownloads(true)).resolves.toMatchObject([row])
  for(const action of [pauseDownload,resumeDownload]){
    for(const raw of [{...row,id:'other'},{...row,status:undefined},{...row,id:''}]){
      shell.invoke.mockResolvedValueOnce(raw)
      await expect(action(row.id)).resolves.toBeNull()
    }
    shell.invoke.mockResolvedValueOnce({...row,status:'paused'})
    await expect(action(row.id)).resolves.toMatchObject({...row,status:'paused'})
  }
  shell.invoke.mockResolvedValueOnce({...row,url:'https://fixture.example/other.mp4'})
  await expect(startDownload(row.url,'Fixture','movie','mp4')).resolves.toBeNull()
})

it('validates exact native person receipt, sha256 and opaque request only',async()=>{
  shell.inside=true;vi.stubGlobal('crypto',webcrypto)
  const owner:NativePersonPortraitOwner={artworkKey:'person-art-v1:'+'a'.repeat(32),provider:'tmdb',titleKind:'movie',titleId:7,personId:8,role:'Cast',portraitUrl:'https://image.tmdb.org/t/p/w185/exact.jpg'}
  const bytes=[137,80,78,71,13,10,26,10]
  const sha256=createHash('sha256').update(Buffer.from(bytes)).digest('hex')
  const raw={...owner,bytes,sha256,mimeType:'image/png'}
  for(const invalid of [{...raw,role:'Director'},{...raw,titleId:9},{...raw,personId:9},{...raw,portraitUrl:owner.portraitUrl+'x'},{...raw,sha256:'b'.repeat(64)}]){
    shell.invoke.mockResolvedValueOnce(invalid);expect(await loadNativePersonPortrait(owner)).toBeNull()
  }
  shell.invoke.mockResolvedValueOnce(raw)
  expect(await loadNativePersonPortrait(owner)).toEqual({dataUrl:'data:image/png;base64,'+Buffer.from(bytes).toString('base64'),sha256})
  expect(shell.invoke).toHaveBeenLastCalledWith('metadata_person_portrait',{artworkKey:owner.artworkKey})
  shell.invoke.mockClear()
  expect(await loadNativePersonPortrait({...owner,artworkKey:owner.portraitUrl})).toBeNull()
  expect(shell.invoke).not.toHaveBeenCalled()
  shell.invoke.mockResolvedValueOnce({tmdbEnabled:true,tvmazeEnabled:false})
  expect(await setNativeMetadataPortraitConsent(false,false)).toBeNull()
})

it('admits only exact source-kind-item opaque backdrop keys for catalogue and detail (never raw source URLs)',async()=>{
  shell.inside=true
  const digest='0123456789abcdef01234567'
  const backdrop=(source:string,kind:string,id:string)=>`${source}:${kind}:${id}:backdrop:${digest}`
  const item=(id:string,kind:string,key:unknown)=>({id,name:'Fixture',categoryId:null,year:2024,plot:null,extension:'webm',artworkKey:`xt-fixture:${kind}:${id}`,backdropArtworkKey:key,backdropUrl:'https://redacted.fixture.invalid/art?secret=fixture'})
  const publication='a'.repeat(32)
  const movieKey=backdrop('xt-fixture','movie','7')
  const seriesKey=backdrop('xt-fixture','series','7')
  shell.invoke.mockResolvedValueOnce({playbackPublication:publication,movies:[item('7','movie',movieKey),item('8','movie',movieKey),item('9','movie','https://fixture.invalid/raw')],series:[item('7','series',seriesKey),item('8','series',backdrop('other-provider','series','8'))]})
  const cat=await loadXtreamCatalogue('xt-fixture')
  expect(cat?.movies[0]).toMatchObject({artworkKey:'xt-fixture:movie:7',backdropArtworkKey:movieKey})
  expect(cat?.movies.slice(1).every(x=>x.backdropArtworkKey===undefined)).toBe(true)
  expect(cat?.series[0]?.backdropArtworkKey).toBe(seriesKey)
  expect(cat?.series[1]?.backdropArtworkKey).toBeUndefined()
  expect(JSON.stringify(cat)).not.toContain('redacted.fixture.invalid')
  shell.invoke.mockResolvedValueOnce({id:'7',name:'Fixture',backdrop:'https://fixture.invalid/raw',backdropArtworkKey:movieKey,artworkKey:'xt-fixture:movie:7'})
  expect(await loadXtreamVodDetails('xt-fixture','7')).toMatchObject({backdrop:null,backdropArtworkKey:movieKey})
  shell.invoke.mockResolvedValueOnce({id:'7',name:'Fixture',backdropArtworkKey:seriesKey})
  expect((await loadXtreamVodDetails('xt-fixture','7'))?.backdropArtworkKey).toBeUndefined()
  shell.invoke.mockResolvedValueOnce({playbackPublication:publication,sourceId:'xt-fixture',seriesId:'7',detailPublication:'d'.repeat(32),plot:null,seasons:[],backdropArtworkKey:seriesKey})
  expect((await loadXtreamSeries('xt-fixture','7'))?.backdropArtworkKey).toBe(seriesKey)
  shell.invoke.mockResolvedValueOnce({playbackPublication:publication,sourceId:'xt-fixture',seriesId:'7',detailPublication:'d'.repeat(32),plot:null,seasons:[],backdropArtworkKey:movieKey})
  expect((await loadXtreamSeries('xt-fixture','7'))?.backdropArtworkKey).toBeUndefined()
})

it('keeps typed poster revisions source-owned and user artwork refs stable', async () => {
  shell.inside = true
  const a = 'xt-fixture:movie:7:poster:0123456789abcdef01234567'
  const b = 'xt-fixture:movie:7:poster:aaaaaaaaaaaaaaaaaaaaaaaa'
  const base = 'xt-fixture:movie:7'
  const row = (id: string, artworkKey: string) => ({ id, name:'Fixture', categoryId:null,
    year:2024, plot:null, extension:'webm', artworkKey })
  shell.invoke.mockResolvedValueOnce({playbackPublication:'b'.repeat(32),movies:[
    row('7', a), row('8',a), row('9','xt-other:movie:9:poster:aaaaaaaaaaaaaaaaaaaaaaaa'),
    row('10','xt-fixture:movie:10:backdrop:0123456789abcdef01234567'), row('11',''),
    row('12','xt-fixture:movie:12'), row('13','xt-other:movie:13'),
  ], series:[]})
  expect((await loadXtreamCatalogue('xt-fixture'))?.movies.map(m=>m.artworkKey)).toEqual([a,'','','','','xt-fixture:movie:12',''])
  shell.invoke.mockResolvedValueOnce({id:'7', name:'Fixture', artworkKey:b})
  expect((await loadXtreamVodDetails('xt-fixture','7'))?.artworkKey).toBe(b)
  expect(xtreamArtworkContentId(a)).toBe('xt:'+base)
  expect(xtreamArtworkContentId(b)).toBe('xt:'+base)
  expect(xtreamArtworkContentId(base)).toBe('xt:'+base)
  expect(xtreamArtworkRouteContentId('/movies/'+encodeURIComponent('xt:xt-fixture:7'))).toBe('xt:'+base)
  expect(xtreamArtworkRouteContentId('/series/'+encodeURIComponent('xt:xt-fixture:7'))).toBe('xt:xt-fixture:series:7')
  expect(xtreamArtworkContentId('another:custom:poster:abc')).toBe('xt:another:custom:poster:abc')
})

it('scopes both typed artwork roles to the selected title, never trusting a key as owner', () => {
  const movie = 'movie:xt:xt-one:42'
  const paired = 'movie:xt:kinora-server:xt-one:42'
  const digest = 'a'.repeat(24)
  const poster = `xt-one:movie:42:poster:${digest}`
  const backdrop = `xt-one:movie:42:backdrop:${digest}`
  expect(xtreamArtworkContentId(backdrop)).toBe('xt:xt-one:movie:42')
  expect(xtreamArtworkRefContentId(movie)).toBe('xt:xt-one:movie:42')
  expect(xtreamArtworkRefContentId(paired)).toBe('xt:xt-one:movie:42')
  expect(xtreamArtworkRefContentId('episode:xt:xt-one:series-id/ep-id')).toBe('xt:xt-one:episode:ep-id')
  expect(xtreamArtworkRefContentId(movie + '\n')).toBeUndefined()
  expect(ownedXtreamArtworkKeyForRef(movie, poster, 'poster')).toBe(poster)
  expect(ownedXtreamArtworkKeyForRef(movie, backdrop, 'backdrop')).toBe(backdrop)
  expect(ownedXtreamArtworkKeyForRef(paired, poster, 'poster')).toBe(poster)
  expect(ownedXtreamArtworkKeyForRef(movie, 'xt-one:movie:42', 'poster')).toBe('xt-one:movie:42')
  expect(ownedXtreamArtworkKeyForRef(paired, 'xt-one:movie:42', 'poster')).toBeUndefined()
  expect(ownedXtreamArtworkKeyForRef(movie, 'xt-one:movie:42', 'backdrop')).toBeUndefined()
  for (const key of [poster.replace('xt-one','xt-two'), poster.replace('movie','series'),
    poster.replace(':42:',':43:'), backdrop, poster + '\n']) {
    expect(ownedXtreamArtworkKeyForRef(movie, key, 'poster')).toBeUndefined()
  }
  expect(ownedXtreamArtworkKeyForRef(movie, poster, 'backdrop')).toBeUndefined()
})

it('verifies exact typed provider receipt key and actual bytes digest, then sends only opaque key and failed digest on explicit retry', async () => {
  shell.inside = true
  vi.stubGlobal('crypto',webcrypto)
  const artworkKey='xt-fixture:movie:7:backdrop:'+'1'.repeat(24)
  const otherKey='xt-fixture:movie:8:backdrop:'+'1'.repeat(24)
  const oldBytes=[137,80,78,71,13,10,26,10]
  const newBytes=[...oldBytes,1,2,3]
  const hash=(bytes:number[])=>createHash('sha256').update(Buffer.from(bytes)).digest('hex')
  const raw=(bytes:number[],key=artworkKey,digest=hash(bytes))=>({artworkKey:key,mimeType:'image/png',bytes,sha256:digest})
  for(const malformed of ['xt-fixture:movie:7',artworkKey+'\n',artworkKey.replace('movie','episode'), 'https://outside.invalid/art.png']){
    expect(isTypedXtreamArtworkHandle(malformed)).toBe(false)
    expect(await loadXtreamArtworkReceipt(malformed)).toBeNull()
  }
  expect(shell.invoke).not.toHaveBeenCalled()
  for(const invalid of [raw(oldBytes,otherKey),raw(oldBytes,artworkKey,'a'.repeat(64)),raw(oldBytes,artworkKey,hash(oldBytes)+'\n')]){
    shell.invoke.mockResolvedValueOnce(invalid)
    expect(await loadXtreamArtworkReceipt(artworkKey)).toBeNull()
  }
  shell.invoke.mockResolvedValueOnce(raw(oldBytes))
  const original=await loadXtreamArtworkReceipt(artworkKey)
  expect(original).toEqual({artworkKey,dataUrl:'data:image/png;base64,'+Buffer.from(oldBytes).toString('base64'),sha256:hash(oldBytes)})
  expect(shell.invoke).toHaveBeenLastCalledWith('xtream_artwork_receipt',{artworkKey})
  shell.invoke.mockClear()
  expect(await retryXtreamArtwork(artworkKey,hash(oldBytes)+'\n')).toEqual({status:'refused'})
  expect(await retryXtreamArtwork(artworkKey,hash(oldBytes).toUpperCase())).toEqual({status:'refused'})
  expect(shell.invoke).not.toHaveBeenCalled()
  for(const status of ['refused','missing','owner-retired','recovery-required','unavailable','same-bytes'] as const){
    shell.invoke.mockResolvedValueOnce({status,reason:'private raw error must not be returned'})
    expect(await retryXtreamArtwork(artworkKey,hash(oldBytes))).toEqual({status})
    expect(shell.invoke).toHaveBeenLastCalledWith('xtream_artwork_retry',{artworkKey,failedSha256:hash(oldBytes)})
  }
  shell.invoke.mockResolvedValueOnce({status:'replaced',artwork:raw(newBytes,otherKey)})
  expect(await retryXtreamArtwork(artworkKey,hash(oldBytes))).toEqual({status:'refused'})
  shell.invoke.mockResolvedValueOnce({status:'changed',artwork:raw(oldBytes)})
  expect(await retryXtreamArtwork(artworkKey,hash(oldBytes))).toEqual({status:'same-bytes'})
  shell.invoke.mockResolvedValueOnce({status:'replaced',artwork:raw(newBytes)})
  expect(await retryXtreamArtwork(artworkKey,hash(oldBytes))).toEqual({status:'replaced',artwork:{artworkKey,dataUrl:'data:image/png;base64,'+Buffer.from(newBytes).toString('base64'),sha256:hash(newBytes)}})
})

it('coalesces only simultaneous exact Guide-origin requests and verifies native receipt/digest before explicit retry',async()=>{
  shell.inside=true;vi.stubGlobal('crypto',webcrypto)
  const origin={guide:'gd-test',channel:'Owned.uk',start:1000,stop:2000,publication:'a'.repeat(32),role:'programme-icon' as const,urlDigest:'b'.repeat(64)}
  const next={...origin,publication:'c'.repeat(32)}
  const bytes=[137,80,78,71,13,10,26,10],replacement=[...bytes,1,2,3]
  const hash=(b:number[])=>createHash('sha256').update(Buffer.from(b)).digest('hex')
  const raw=(b:number[],o=origin,digest=hash(b))=>({origin:o,mimeType:'image/png',bytes:b,sha256:digest})
  let release!:(x:unknown)=>void
  shell.invoke.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}))
  const a=loadProgrammeArtworkReceipt(origin),b=loadProgrammeArtworkReceipt(origin)
  expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('programme_artwork_receipt',{origin})
  release(raw(bytes))
  expect(await a).toEqual(await b)
  shell.invoke.mockResolvedValueOnce(raw(bytes))
  expect(await loadProgrammeArtworkReceipt(origin)).toMatchObject({origin,sha256:hash(bytes)})
  expect(shell.invoke).toHaveBeenCalledTimes(2)
  shell.invoke.mockResolvedValueOnce(raw(bytes,origin))
  expect(await loadProgrammeArtworkReceipt(next)).toBeNull()
  shell.invoke.mockResolvedValueOnce(raw(bytes,next,'0'.repeat(64)))
  expect(await loadProgrammeArtworkReceipt(next)).toBeNull()
  shell.invoke.mockClear()
  expect(await retryProgrammeArtwork(origin,hash(bytes).toUpperCase())).toEqual({status:'refused'})
  expect(await retryProgrammeArtwork({...origin,publication:'malformed'},hash(bytes))).toEqual({status:'refused'})
  expect(shell.invoke).not.toHaveBeenCalled()
  shell.invoke.mockResolvedValueOnce({status:'changed',artwork:raw(replacement,next)})
  expect(await retryProgrammeArtwork(origin,hash(bytes))).toEqual({status:'refused'})
  shell.invoke.mockResolvedValueOnce({status:'changed',artwork:raw(bytes)})
  expect(await retryProgrammeArtwork(origin,hash(bytes))).toEqual({status:'same-bytes'})
  shell.invoke.mockResolvedValueOnce({status:'replaced',artwork:raw(replacement)})
  expect(await retryProgrammeArtwork(origin,hash(bytes))).toMatchObject({status:'replaced',artwork:{origin,sha256:hash(replacement)}})
  expect(shell.invoke).toHaveBeenLastCalledWith('programme_artwork_retry',{origin,failedSha256:hash(bytes)})
})

it('requires one actual boolean per folder and never fabricates availability', async () => {
  const paths = ['/authored/one', '/authored/two']
  shell.inside = false
  await expect(checkLocalPathsExist([])).resolves.toEqual([])
  await expect(checkLocalPathsExist(paths)).rejects.toThrow(/native app/)
  shell.inside = true
  for (const receipt of [[true], [true, 'true'], null]) {
    shell.invoke.mockResolvedValueOnce(receipt)
    await expect(checkLocalPathsExist(paths)).rejects.toThrow(/could not be verified/)
  }
  shell.invoke.mockRejectedValueOnce(new Error('Authored refusal'))
  await expect(checkLocalPathsExist(paths)).rejects.toThrow(/could not be verified/)
  shell.invoke.mockResolvedValueOnce([true, false])
  await expect(checkLocalPathsExist(paths)).resolves.toEqual([true, false])
  const many = Array.from({ length: 65 }, (_, i) => '/authored/folder-' + i)
  shell.invoke.mockReset()
  shell.invoke.mockResolvedValueOnce(Array(64).fill(true)).mockResolvedValueOnce([false])
  await expect(checkLocalPathsExist(many)).resolves.toEqual([...Array(64).fill(true), false])
  expect(shell.invoke).toHaveBeenNthCalledWith(1, 'check_local_paths_exist', { paths: many.slice(0, 64) })
  expect(shell.invoke).toHaveBeenNthCalledWith(2, 'check_local_paths_exist', { paths: many.slice(64) })
})

it('requires actual typed native DVR snapshots for backup restoration, not browser mocks or malformed replies', async () => {
  shell.inside = false
  await expect(dvrGetConfig({ requireReceipt: true })).rejects.toThrow(/native app/)
  await expect(dvrGetRules({ requireReceipt: true })).rejects.toThrow(/native app/)
  shell.inside = true
  shell.invoke.mockResolvedValueOnce({ malformed: true })
  await expect(dvrGetRules({ requireReceipt: true })).rejects.toThrow()
  shell.invoke.mockResolvedValueOnce([{ id: 'incomplete' }])
  await expect(dvrGetRules({ requireReceipt: true })).rejects.toThrow()
  shell.invoke.mockResolvedValueOnce([])
  await expect(dvrGetRules({ requireReceipt: true })).resolves.toEqual([])
  shell.invoke.mockResolvedValueOnce(null)
  await expect(dvrGetConfig({ requireReceipt: true })).rejects.toThrow()
  const configured = {
    storagePath: '/authored/path', maxStorageBytes: 1000, minFreeDiskSpaceBytes: 100,
    defaultPaddingStartMins: 0, defaultPaddingEndMins: 0, retentionDays: 30,
    autoDeleteUnprotected: false, timeshiftBufferMins: 60,
  }
  shell.invoke.mockResolvedValueOnce(configured)
  await expect(dvrGetConfig({ requireReceipt: true })).resolves.toEqual(configured)
})

it('admits only bounded checked local music disc numbers without dropping legacy tracks', async () => {
  shell.inside = true
  const data = [1, 2, 999, undefined, null, 0, 1000, -1, 1.5, '2', '2/2']
  shell.invoke.mockResolvedValueOnce({ movies: [], series: [], music: data.map((discNumber, i) => ({
    id: 'la_discTest' + i, libraryId: 'music-tags', title: 'Local track ' + i,
    discNumber, trackNumber: 1, durationSecs: 15, format: 'flac',
  })) })
  const catalogue = await getLocalMediaCatalogue({ requireReceipt: true })
  expect(catalogue.music?.map(track => track.discNumber)).toEqual(
    [1, 2, 999, null, null, null, null, null, null, null, null],
  )
  expect(catalogue.music?.every(track => track.trackNumber === 1 && track.format === 'flac')).toBe(true)
})

it('receives every admitted local music owner after the old 10,000 cutoff and refuses oversized or malformed receipts', async () => {
  shell.inside = true
  const track = (i: number, libraryId = 'owner-first') => ({ id: 'la_track' + i, libraryId, title: 'Track ' + i, durationSecs: 1, format: 'wav' })
  const head = Array.from({ length: 10_000 }, (_, i) => track(i))
  const tail = track(10_000, 'owner-later')
  shell.invoke.mockResolvedValueOnce({ movies: [], series: [], music: [...head, tail], totalMediaBytes: 0 })
  const receipt = await getLocalMediaCatalogue({ requireReceipt: true })
  expect(receipt.music).toHaveLength(10_001)
  expect(receipt.music?.at(-1)).toMatchObject({ id: tail.id, libraryId: 'owner-later' })
  shell.invoke.mockResolvedValueOnce({ movies: [], series: [], music: Array.from({ length: 25_001 }, (_, i) => track(i)), totalMediaBytes: 0 })
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).rejects.toThrow(/25,000-track/)
  shell.invoke.mockResolvedValueOnce({ movies: [], series: [], music: [track(0), { ...track(1), title: '' }], totalMediaBytes: 0 })
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).rejects.toThrow(/could not be verified/)
  shell.invoke.mockResolvedValueOnce({ movies: [], series: [], music: [track(0), track(0,'other')], totalMediaBytes: 0 })
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).rejects.toThrow(/could not be verified/)
  shell.invoke.mockRejectedValueOnce({ code: 'storage', message: 'Local catalogue could not be verified.' })
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).rejects.toThrow(/could not be verified/)
  shell.invoke.mockRejectedValueOnce({ code: 'too-large', message: 'Local music catalogue exceeds the limit.' })
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).rejects.toThrow(/25,000-track/)
  shell.invoke.mockResolvedValueOnce({ movies: [], series: [], music: [], totalMediaBytes: 0 })
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).resolves.toEqual({ movies: [], series: [], music: [], totalMediaBytes: 0 })
  shell.inside = false
  await expect(getLocalMediaCatalogue({ requireReceipt: true })).rejects.toThrow(/Native local catalogue/)
})

it('admits exact FLAC cover digests only and verifies native returned bytes independently', async () => {
  shell.inside = true
  vi.stubGlobal('crypto',webcrypto)
  const bytes = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==','base64')]
  const digest = createHash('sha256').update(Uint8Array.from(bytes)).digest('hex')
  const base = {id:'la_123',libraryId:'music',title:'Owned track',durationSecs:10,format:'flac'}
  shell.invoke.mockResolvedValueOnce({movies:[],series:[],music:[{...base,embeddedCoverSha256:digest},{...base,id:'la_wav',format:'wav',embeddedCoverSha256:digest},{...base,id:'la_bad',embeddedCoverSha256:'../cover.png'}]})
  const catalogue=await getLocalMediaCatalogue({requireReceipt:true})
  expect(catalogue.music?.map(row=>row.embeddedCoverSha256)).toEqual([digest,undefined,undefined])
  shell.invoke.mockResolvedValueOnce({mimeType:'image/png',bytes})
  expect(await loadLocalEmbeddedCover('la_123',digest)).toBe(`data:image/png;base64,${Buffer.from(bytes).toString('base64')}`)
  expect(shell.invoke).toHaveBeenLastCalledWith('load_local_media_artwork',{mediaId:'la_123',variant:'cover'})
  shell.invoke.mockResolvedValueOnce({mimeType:'image/png',bytes:[...bytes,1]})
  expect(await loadLocalEmbeddedCover('la_123',digest)).toBeNull()
  shell.invoke.mockResolvedValueOnce({mimeType:'image/gif',bytes})
  expect(await loadLocalEmbeddedCover('la_123',digest)).toBeNull()
  shell.invoke.mockClear()
  expect(await loadLocalEmbeddedCover('../cover.png',digest)).toBeNull()
  expect(shell.invoke).not.toHaveBeenCalled()
})

it('uses a dedicated matching 5 MiB embedded bound and canonical native decimal u64 identity without widening generic artwork',async()=>{
  expect(MAX_EMBEDDED_COVER_BYTES).toBe(5*1024*1024)
  expect(isNativeEmbeddedCoverOwnerId('la_0')).toBe(true)
  expect(isNativeEmbeddedCoverOwnerId('la_18446744073709551615')).toBe(true)
  for(const id of ['la_00','la_18446744073709551616','la_123x','la_+1','la_-1','la_1/cover'])expect(isNativeEmbeddedCoverOwnerId(id)).toBe(false)
  shell.inside=true
  // Length-only oversized proxy avoids allocating a rejected 5 MiB payload.
  const tooBig=new Proxy([],{get:(array,key)=>key==='length'?MAX_EMBEDDED_COVER_BYTES+1:Reflect.get(array,key)})
  shell.invoke.mockResolvedValueOnce({mimeType:'image/png',bytes:tooBig})
  expect(await loadLocalEmbeddedCover('la_1','a'.repeat(64))).toBeNull()
  const genericTooBig=new Proxy([],{get:(array,key)=>key==='length'?4*1024*1024+1:Reflect.get(array,key)})
  expect(()=>parseArtwork({mimeType:'image/png',bytes:genericTooBig})).toThrow()
})

const valid = { name: 'Kinora', version: '0.1.0', profile: 'release', os: 'linux', arch: 'x86_64', tauriVersion: '2.12.5' }

describe('native boundary', () => {
  it('reads only the configured downloads capacity and preserves unknown and unsupported states', async () => {
    const { getDownloadStorageCapacity } = await import('./native')
    shell.inside = false
    await expect(getDownloadStorageCapacity()).resolves.toEqual({ status: 'unsupported' })
    expect(shell.invoke).not.toHaveBeenCalled()

    shell.inside = true
    shell.invoke
      .mockResolvedValueOnce({ status: 'available', availableBytes: 0, totalBytes: 100 })
      .mockResolvedValueOnce({ status: 'available', availableBytes: 101, totalBytes: 100 })
      .mockRejectedValueOnce(new Error('Fixture driver unavailable'))
      .mockResolvedValueOnce({ status: 'unsupported' })
    await expect(getDownloadStorageCapacity()).resolves.toEqual({ status: 'available', availableBytes: 0, totalBytes: 100 })
    await expect(getDownloadStorageCapacity()).resolves.toEqual({ status: 'unavailable' })
    await expect(getDownloadStorageCapacity()).resolves.toEqual({ status: 'unavailable' })
    await expect(getDownloadStorageCapacity()).resolves.toEqual({ status: 'unsupported' })
    expect(shell.invoke.mock.calls).toEqual(Array.from({ length: 4 }, () => ['get_download_storage_capacity']))
  })

  it('does not make direct OpenSubtitles requests outside the native shell', async () => {
    shell.inside = false
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(fetchSubtitle('https://api.opensubtitles.com/api/v1/subtitles')).resolves.toBeNull()
    await expect(downloadOpensubtitlesFile(42, 'api-key')).resolves.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('preserves guarded native subtitle errors for the UI', async () => {
    shell.inside = true
    shell.invoke.mockRejectedValueOnce(new Error('OpenSubtitles rate limit reached.'))
    await expect(fetchSubtitle('https://api.opensubtitles.com/api/v1/subtitles')).rejects.toThrow('OpenSubtitles rate limit reached.')
  })

  it('accepts the shape the Rust app_info command serialises', () => {
    expect(parseAppInfo(valid)).toEqual(valid)
  })

  it('normalizes a full GitHub SHA fallback to the short native build identity', () => {
    const full = 'abcdef0123456789abcdef0123456789abcdef01'
    expect(parseAppInfo({ ...valid, commitHash: full }).commitHash).toBe('abcdef01')
    expect(parseAppInfo({ ...valid, commitHash: 'deadbeef' }).commitHash).toBe('deadbeef')
    for (const invalid of ['abcdef0', 'abcdef012', 'abcdef0123456789abcdef0123456789abcdef0', 'abcdef0123456789abcdef0123456789abcdef012']) {
      expect(parseAppInfo({ ...valid, commitHash: invalid }).commitHash).toBeUndefined()
    }
  })

  it('rejects malformed or unexpected responses', () => {
    expect(() => parseAppInfo(null)).toThrow()
    expect(() => parseAppInfo({ ...valid, profile: 'staging' })).toThrow()
    expect(() => parseAppInfo({ ...valid, version: 1 })).toThrow()
    expect(() => parseAppInfo({ ...valid, version: 'vv1.2.3' })).toThrow()
    expect(() => parseAppInfo({ ...valid, version: '1.2.3-' })).toThrow()
    expect(parseAppInfo({ ...valid, version: 'v1.2.3' }).version).toBe('1.2.3')
    expect(() => parseAppInfo({ ...valid, os: 'x'.repeat(65) })).toThrow()
    const { arch: _arch, ...missing } = valid
    expect(() => parseAppInfo(missing)).toThrow()
  })

  it('drops fields the frontend does not know about', () => {
    expect(parseAppInfo({ ...valid, injected: '<script>' })).toEqual(valid)
  })

  it('accepts only bounded, recognised raster image bytes from the logo command', () => {
    const png = [137, 80, 78, 71, 13, 10, 26, 10]
    expect(parseChannelLogo({ mimeType: 'image/png', bytes: png })).toEqual({ mimeType: 'image/png', bytes: new Uint8Array(png) })
    expect(parseChannelLogo(null)).toBeNull()
    expect(() => parseChannelLogo({ mimeType: 'image/svg+xml', bytes: [60, 115, 118, 103] })).toThrow()
    expect(() => parseChannelLogo({ mimeType: 'image/png', bytes: [256] })).toThrow()
    expect(() => parseChannelLogo({ mimeType: 'image/png', bytes: Array(256 * 1024 + 1).fill(0) })).toThrow()
  })

  it('accepts larger artwork images up to 4MB for programmes and posters', () => {
    const jpeg = [255, 216, 255, 224]
    expect(parseArtwork({ mimeType: 'image/jpeg', bytes: jpeg })).toEqual({ mimeType: 'image/jpeg', bytes: new Uint8Array(jpeg) })
    expect(parseArtwork(null)).toBeNull()
    // 500 KB image exceeds logo limit (256 KB) but is valid for artwork (up to 4 MB)
    const largeArt = Array(500 * 1024).fill(128)
    expect(parseArtwork({ mimeType: 'image/jpeg', bytes: largeArt })?.bytes.length).toBe(500 * 1024)
    expect(() => parseArtwork({ mimeType: 'image/jpeg', bytes: Array(4 * 1024 * 1024 + 1).fill(0) })).toThrow()
  })

  it('resolves to null outside the native shell instead of throwing', async () => {
    await expect(getAppInfo()).resolves.toBeNull()
    await expect(loadChannelLogo('https://img.example/logo.png', 'tvg:bbcone.uk', 'bbcone.uk')).resolves.toBeNull()
    await expect(loadXtreamArtwork('art-key-1')).resolves.toBeNull()
    await expect(loadProgrammeArtwork('https://img.example/prog.jpg')).resolves.toBeNull()
  })

  it('refuses an unversioned Xtream playback command and forwards the exact current publication',async()=>{
    shell.inside=true
    const publication='a'.repeat(32)
    const opened={url:"kstream://localhost/0123456789abcdef0123456789abcdef",session:1}
    await expect(openStream('xtream://xt-fixture/movie/7?ext=mp4')).rejects.toMatchObject({code:'storage'})
    expect(shell.invoke).not.toHaveBeenCalled()
    shell.invoke.mockResolvedValueOnce(opened)
    await expect(openStream(`xtream://xt-fixture/movie/7?ext=mp4&publication=${publication}`)).resolves.toEqual(opened)
    expect(shell.invoke).toHaveBeenLastCalledWith('open_xtream_stream',{sourceId:'xt-fixture',streamType:'movie',itemId:'7',extension:'mp4',publication})
  })

  it('requires exact episode detail receipt and parent for native playback',async()=>{
    shell.inside=true
    const publication='a'.repeat(32),detailPublication='b'.repeat(32),parentSeries='series-a'
    const base=`xtream://xt-fixture/series/same?ext=mp4&publication=${publication}`
    await expect(openStream(base)).rejects.toMatchObject({code:'storage'})
    await expect(openStream(`${base}&parentSeries=${parentSeries}&detailPublication=${detailPublication}&parentSeries=series-b`)).rejects.toMatchObject({code:'storage'})
    expect(shell.invoke).not.toHaveBeenCalled()
    const opened={url:"kstream://localhost/0123456789abcdef0123456789abcdef",session:1}
    shell.invoke.mockResolvedValueOnce(opened)
    await expect(openStream(`${base}&parentSeries=${parentSeries}&detailPublication=${detailPublication}`)).resolves.toEqual(opened)
    expect(shell.invoke).toHaveBeenLastCalledWith('open_xtream_stream',{sourceId:'xt-fixture',streamType:'series',itemId:'same',extension:'mp4',publication,parentSeries,detailPublication})
    shell.invoke.mockResolvedValueOnce({sourceId:'xt-fixture',seriesId:'series-b',playbackPublication:publication,detailPublication,plot:null,seasons:[]})
    await expect(loadXtreamSeries('xt-fixture',parentSeries)).rejects.toThrow()
  })

  it('validates bounded series genres, cast, and episode release dates from native metadata', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({
      playbackPublication:'c'.repeat(32),sourceId:'source-1',seriesId:'series-1',detailPublication:'d'.repeat(32),plot: 'Orbiting colonies.',
      genre: 'Drama, Mystery',
      cast: 'Ada Actor, Bo Performer',
      seasons: [{ number: 1, episodes: [{
        id: 'ep-1', number: 1, title: 'Departure', plot: 'The voyage begins.',
        runtimeSeconds: 3000, releaseDate: '2026-12-08', extension: 'mp4', artworkKey: 'src:episode:ep-1',
      }] }],
    })
    await expect(loadXtreamSeries('source-1', 'series-1')).resolves.toMatchObject({
      genre: 'Drama, Mystery',
      cast: 'Ada Actor, Bo Performer',
      seasons: [{ episodes: [{ releaseDate: '2026-12-08',parentSeries:'series-1',detailPublication:'d'.repeat(32) }] }],
    })

    shell.invoke.mockResolvedValueOnce({
      plot: null, genre: 'x'.repeat(513), cast: [],
      seasons: [{ number: 1, episodes: [{ id: 'ep-1', number: 1, title: 'Departure', plot: null,
        runtimeSeconds: null, releaseDate: 'x'.repeat(65), extension: 'mp4', artworkKey: 'src:episode:ep-1' }] }],
    })
    await expect(loadXtreamSeries('source-1', 'series-1')).rejects.toThrow('Kinora could not read this provider series.')
  })

  it('reports browser storage as unavailable instead of fabricating zero measurements', async () => {
    await expect(getStorageVolumesInfo()).resolves.toBeNull()
  })

  it('preserves a confirmed native zero while distinguishing malformed or unavailable storage reads', async () => {
    shell.inside = true
    const empty = {
      volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0,
      percentUsed: 0, mediaIndexedBytes: 0, mediaItemCount: 0,
    }
    shell.invoke.mockResolvedValueOnce(empty)
      .mockResolvedValueOnce({ ...empty, mediaItemCount: '0' })
      .mockRejectedValueOnce(new Error('synthetic native storage refusal'))
    await expect(getStorageVolumesInfo()).resolves.toEqual(empty)
    await expect(getStorageVolumesInfo()).resolves.toBeNull()
    await expect(getStorageVolumesInfo()).resolves.toBeNull()
    expect(shell.invoke.mock.calls).toEqual(Array.from({ length: 3 }, () => ['get_storage_volumes_info']))
  })

  it('distinguishes browser unavailability, native selection, cancellation, and picker errors', async () => {
    shell.inside = false
    await expect(selectLocalMediaFolder('/media/films')).resolves.toEqual({ status: 'unsupported' })
    expect(shell.invoke).not.toHaveBeenCalled()

    shell.inside = true
    shell.invoke.mockResolvedValueOnce('/media/selected')
    await expect(selectLocalMediaFolder('/media/films')).resolves.toEqual({ status: 'selected', path: '/media/selected' })
    expect(shell.invoke).toHaveBeenLastCalledWith('select_local_media_folder', { folderPath: '/media/films' })

    shell.invoke.mockResolvedValueOnce(null)
    await expect(selectLocalMediaFolder('/media/films')).resolves.toEqual({ status: 'cancelled' })

    shell.invoke.mockRejectedValueOnce(new Error('native picker failed'))
    await expect(selectLocalMediaFolder()).rejects.toThrow('Could not open the folder picker.')
  })

  it('confirms encrypted metadata and Trakt writes by reading the same profile back', async () => {
    shell.inside = true
    const metadata: MetadataCredentials = {
      tmdbApiKey: 'metadata-key', tvdbApiKey: '', tvdbPin: '', opensubtitlesApiKey: '', traktProfiles: {},
    }
    shell.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(metadata)
    await expect(saveMetadataCredentialsVault(metadata)).resolves.toBe(true)
    shell.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ...metadata, tmdbApiKey: '' })
    await expect(saveMetadataCredentialsVault(metadata)).resolves.toBe(false)

    const trakt: TraktVaultCredentials = {
      clientSecret: '', accessToken: 'profile-token', refreshToken: '', expiresAt: 10,
    }
    shell.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(trakt)
    await expect(saveTraktCredentialsVault('profile-1', trakt)).resolves.toBe(true)
    expect(shell.invoke).toHaveBeenLastCalledWith('load_trakt_credentials', { profileId: 'profile-1' })
  })

  it('fetches and converts channel logo, xtream artwork and programme artwork to data URLs inside native shell', async () => {
    shell.inside = true
    const pngBytes = [137, 80, 78, 71, 13, 10, 26, 10]
    shell.invoke.mockResolvedValueOnce({ mimeType: 'image/png', bytes: pngBytes })
    const dataUrl = await loadChannelLogo('https://img.example/bbc.png', 'tvg:bbcone.uk', 'bbcone.uk')
    expect(shell.invoke).toHaveBeenCalledWith('fetch_channel_logo', {
      url: 'https://img.example/bbc.png',
      channelKey: 'tvg:bbcone.uk',
      tvgId: 'bbcone.uk',
    })
    expect(dataUrl).toContain('data:image/png;base64,')

    // Second call with same key should be served from memory cache without invoking again
    const cached = await loadChannelLogo('https://img.example/bbc.png', 'tvg:bbcone.uk', 'bbcone.uk')
    expect(cached).toBe(dataUrl)
    expect(shell.invoke).toHaveBeenCalledTimes(1)

    shell.invoke.mockResolvedValueOnce({ mimeType: 'image/png', bytes: pngBytes })
    const artUrl = await loadXtreamArtwork('art-key-1')
    expect(shell.invoke).toHaveBeenCalledWith('xtream_artwork', { artworkKey: 'art-key-1' })
    expect(artUrl).toContain('data:image/png;base64,')

    shell.invoke.mockResolvedValueOnce({ mimeType: 'image/jpeg', bytes: [255, 216, 255, 224] })
    const progUrl = await loadProgrammeArtwork('https://img.example/prog.jpg')
    expect(shell.invoke).toHaveBeenCalledWith('fetch_programme_artwork', { url: 'https://img.example/prog.jpg' })
    expect(progUrl).toContain('data:image/jpeg;base64,')

    const cachedProg = await loadProgrammeArtwork('https://img.example/prog.jpg')
    expect(cachedProg).toBe(progUrl)
  })

  it('does not reuse a channel logo promise after its explicit URL changes', async () => {
    shell.inside = true
    const channelKey = `logo-url-change-${Math.random()}`
    const tvgId = 'shared.channel'
    const firstBytes = [137, 80, 78, 71, 13, 10, 26, 10, 1]
    const secondBytes = [137, 80, 78, 71, 13, 10, 26, 10, 2]
    shell.invoke
      .mockResolvedValueOnce({ mimeType: 'image/png', bytes: firstBytes })
      .mockResolvedValueOnce({ mimeType: 'image/png', bytes: secondBytes })

    const first = await loadChannelLogo('https://images.example/source-a.png', channelKey, tvgId)
    const second = await loadChannelLogo('https://images.example/source-b.png', channelKey, tvgId)

    expect(shell.invoke).toHaveBeenCalledTimes(2)
    expect(shell.invoke).toHaveBeenLastCalledWith('fetch_channel_logo', {
      url: 'https://images.example/source-b.png', channelKey, tvgId,
    })
    expect(second).not.toBe(first)
  })

  it('explicit artwork cache clear retires old logo promises, including a late old failure', async () => {
    shell.inside = true
    const channelKey = 'pl-clear-logo~raw'
    const url = 'https://images.example/clear-logo.png'
    const bytes = [137, 80, 78, 71, 13, 10, 26, 10, 2]
    let resolveOld!: (value: unknown) => void
    shell.invoke
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce({ mimeType: 'image/png', bytes })
    const old = loadChannelLogo(url, channelKey, 'shared')
    await expect(clearArtworkCache()).resolves.toBe(20)
    expect(shell.invoke).toHaveBeenLastCalledWith('clear_artwork_cache', {})
    const current = await loadChannelLogo(url, channelKey, 'shared')
    expect(current).toContain('data:image/png;base64,')
    resolveOld(null)
    await expect(old).resolves.toBeNull()
    await expect(loadChannelLogo(url, channelKey, 'shared')).resolves.toBe(current)
    expect(shell.invoke).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['programme', 'missing'], ['programme', 'rejected'],
    ['local', 'missing'], ['local', 'rejected'],
  ])('keeps replacement %s artwork when a pre-clear read finishes as %s', async (kind, outcome) => {
    shell.inside = true
    const read = kind === 'programme'
      ? () => loadProgrammeArtwork(`https://images.example/clear-${outcome}.png`)
      : () => loadLocalMediaArtwork(`clear-${outcome}`, 'still')
    let finishOld!: () => void
    shell.invoke
      .mockReturnValueOnce(new Promise((resolve, reject) => {
        finishOld = () => outcome === 'missing' ? resolve(null) : reject(new Error('Old read failed'))
      }))
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce({ mimeType: 'image/png', bytes: [137, 80, 78, 71, 13, 10, 26, 10] })

    const old = read()
    await expect(clearArtworkCache()).resolves.toBe(20)
    const current = await read()
    expect(current).toContain('data:image/png;base64,')
    finishOld()
    await expect(old).resolves.toBeNull()
    await expect(read()).resolves.toBe(current)
    expect(shell.invoke).toHaveBeenCalledTimes(3)
  })

  it('preserves the retry reason and deadline when a superseded artwork request rejects', async () => {
    vi.useFakeTimers()
    try {
      shell.inside = true
      const key = 'replacement-timeout'
      const url = 'https://images.example/replacement.jpg'
      let rejectOld!: (error: Error) => void
      shell.invoke
        .mockReturnValueOnce(new Promise((_, reject) => { rejectOld = reject }))
        .mockResolvedValueOnce({ artwork: null, failure: { reason: 'timeout', retryAfterMs: 30_000 } })

      const old = loadCachedArtwork(key, url)
      await expect(loadCachedArtwork(key, url, true)).resolves.toBeNull()
      expect(getArtworkFailure(key, url)).toEqual({ reason: 'timeout', retryAfterMs: 30_000 })
      vi.advanceTimersByTime(1_000)
      rejectOld(new Error('Old read failed'))
      await expect(old).resolves.toBeNull()
      expect(getArtworkFailure(key, url)).toEqual({ reason: 'timeout', retryAfterMs: 29_000 })
      vi.advanceTimersByTime(29_000)
      expect(getArtworkFailure(key, url)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a forced artwork refresh cached when an older request fails later', async () => {
    shell.inside = true
    let resolveOld!: (value: unknown) => void
    let resolveRefresh!: (value: unknown) => void
    shell.invoke
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveRefresh = resolve }))
      .mockResolvedValue({ artwork: { mimeType: 'image/jpeg', bytes: [255, 216, 255, 224] }, failure: null })

    const key = `refresh-race-${Math.random()}`
    const url = 'https://img.example/race.jpg'
    const oldRequest = loadCachedArtwork(key, url)
    const refreshRequest = loadCachedArtwork(key, url, true)

    resolveOld({ artwork: null, failure: null })
    await expect(oldRequest).resolves.toBeNull()

    const sharedRefresh = loadCachedArtwork(key, url)
    expect(shell.invoke).toHaveBeenCalledTimes(2)

    resolveRefresh({ artwork: { mimeType: 'image/jpeg', bytes: [255, 216, 255, 224] }, failure: null })
    const refreshed = await refreshRequest
    await expect(sharedRefresh).resolves.toBe(refreshed)
    expect(refreshed).toContain('data:image/jpeg;base64,')
  })

  it('retains only typed, bounded artwork failure details for the diagnostics UI', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
    try {
      shell.inside = true
      const key = `failure-${Math.random()}`
      const url = 'https://art.example/image.jpg?token=private'
      shell.invoke.mockResolvedValueOnce({
        artwork: null,
        failure: { reason: 'authentication-required', retryAfterMs: 30_000 },
      })
      await expect(loadCachedArtwork(key, url)).resolves.toBeNull()
      expect(getArtworkFailure(key, url)).toMatchObject({ reason: 'authentication-required', retryAfterMs: 30_000 })
      expect(JSON.stringify(getArtworkFailure(key, url))).not.toContain('private')

      shell.invoke.mockResolvedValueOnce({
        artwork: null,
        failure: { reason: 'provider-unreachable', retryAfterMs: 30_001 },
      })
      await expect(loadCachedArtwork(`${key}-bad`, url)).resolves.toBeNull()
      expect(getArtworkFailure(`${key}-bad`, url)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

const channel = { key: 'tvg:news.uk', tvgId: 'news.uk', name: 'News HD', group: 'News', logo: 'https://img.example/n.png', language: 'English', country: 'GB', chno: 101, streamUrl: 'https://s.example/news.m3u8', streamDisplay: 'https://s.example/…' }
const report = { channels: [channel, { ...channel, key: 'name:00ff00ff00ff00ff', tvgId: null, group: null, logo: null, language: null, country: null, chno: null }], skipped: 1, duplicates: 2, warnings: ['Line 4: entry has no stream address.'], host: 'playlists.example' }

describe('playlist boundary', () => {
  it('accepts the report shape the Rust ingest commands serialise', () => {
    expect(parsePlaylistReport(report)).toEqual(report)
  })

  it('drops fields it does not know about, on the report and on each channel', () => {
    const parsed = parsePlaylistReport({ ...report, extra: 1, channels: [{ ...channel, injected: '<script>' }] })
    expect(parsed.channels[0]).toEqual(channel)
    expect('extra' in parsed).toBe(false)
  })

  it('rejects malformed reports and channels', () => {
    const bad: unknown[] = [
      null, 'text', { ...report, channels: 'many' }, { ...report, skipped: -1 }, { ...report, duplicates: 1.5 },
      { ...report, warnings: Array(21).fill('w') }, { ...report, host: 5 },
      { ...report, channels: [{ ...channel, name: 7 }] }, { ...report, channels: [{ ...channel, name: '' }] },
      { ...report, channels: [{ ...channel, chno: 0 }] }, { ...report, channels: [{ ...channel, chno: 2.5 }] },
      { ...report, channels: [{ ...channel, logo: 'x'.repeat(2049) }] }, { ...report, channels: [{ ...channel, streamUrl: null }] }, { ...report, channels: [{ ...channel, streamDisplay: undefined }] },
      { ...report, channels: Array(50_001).fill(channel) },
    ]
    for (const raw of bad) expect(() => parsePlaylistReport(raw)).toThrow()
  })

  it('maps Rust errors to typed errors and never echoes unrecognised ones', () => {
    const e = toIngestError({ code: 'blocked', message: '10.0.0.1 is a local, private or reserved network address.' })
    expect(e).toBeInstanceOf(IngestError)
    expect([e.code, e.message]).toEqual(['blocked', '10.0.0.1 is a local, private or reserved network address.'])
    expect(toIngestError({ code: 'invalid-schedule', message: 'Recording end time must be after its start time.' }).code).toBe('invalid-schedule')
    for (const raw of [{ code: 'teapot', message: 'x' }, { code: 'timeout', message: 'x'.repeat(501) }, 'Command fetch_playlist not allowed by ACL', null]) {
      const unknown = toIngestError(raw)
      expect(unknown.code).toBe('internal')
      expect(unknown.message).not.toContain('ACL')
    }
  })

  it('resolves to null outside the native shell', async () => {
    await expect(fetchPlaylist('https://playlists.example/list.m3u')).resolves.toBeNull()
    await expect(readPlaylistFile(new File(['#EXTM3U'], 'list.m3u'))).resolves.toBeNull()
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('calls the Rust commands and validates what comes back', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValue(report)
    await expect(fetchPlaylist('https://playlists.example/list.m3u')).resolves.toEqual(report)
    expect(shell.invoke).toHaveBeenLastCalledWith('fetch_playlist', { url: 'https://playlists.example/list.m3u' })

    await expect(readPlaylistFile(new File(['#EXTM3U\n'], 'list.m3u'))).resolves.toEqual(report)
    expect(shell.invoke).toHaveBeenLastCalledWith('parse_playlist_text', { text: '#EXTM3U\n' })

    shell.invoke.mockResolvedValue({ ...report, channels: [{ ...channel, name: null }] })
    await expect(fetchPlaylist('https://playlists.example/list.m3u')).rejects.toThrow('unexpected shape')
  })

  it('passes an optional Setup operation id and cancels only through the native command', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValue(report)
    await fetchPlaylist('https://playlists.example/list.m3u', 'playlist-setup-1')
    expect(shell.invoke).toHaveBeenLastCalledWith('fetch_playlist', { url: 'https://playlists.example/list.m3u', operationId: 'playlist-setup-1' })
    shell.invoke.mockResolvedValueOnce(true)
    await expect(cancelSetupFetch('playlist-setup-1')).resolves.toBe(true)
    expect(shell.invoke).toHaveBeenLastCalledWith('cancel_setup_fetch', { operationId: 'playlist-setup-1' })
    shell.inside = false
    await expect(cancelSetupFetch('playlist-setup-1')).resolves.toBe(false)
  })

  it('surfaces Rust refusals as IngestError', async () => {
    shell.inside = true
    shell.invoke.mockRejectedValue({ code: 'timeout', message: 'playlists.example did not send the playlist in time.' })
    await expect(fetchPlaylist('https://playlists.example/list.m3u')).rejects.toMatchObject({ name: 'IngestError', code: 'timeout' })
  })

  it('refuses oversized files before reading them or calling Rust', async () => {
    shell.inside = true
    const big = new File([new Uint8Array(MAX_PLAYLIST_BYTES + 1)], 'big.m3u')
    await expect(readPlaylistFile(big)).rejects.toMatchObject({ code: 'too-large' })
    expect(shell.invoke).not.toHaveBeenCalled()
  })
})

describe('exact persisted Stalker native bridge', () => {
  const owner = 'pl-alpha'
  const itemId = "7/'"
  const receipt = (sourceId=owner, publication=1) => ({
    source: { id:sourceId,name:'Fixture A',origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,
      channels:[{key:'stalker-live:7%2F%27',tvgId:`stalker:${sourceId}/7%2F%27`,name:'Owned live',group:'Fixture',chno:1,broadcastRole:'channel'}] },
    catalogue: { ownerId:sourceId,publication,name:'Fixture',genres:[{id:'genre',title:'Fixture',alias:'Fixture'}],
      channels:[{id:itemId,number:1,name:'Owned live',hasLogo:false,genreId:'genre'}],
      vod:[{id:itemId,name:'Owned VOD',hasPoster:true,year:null,categoryId:null}] },
  })
  it('accepts exact saved row and owner route only, no raw credentials or source aliases', () => {
    expect(parseOwnedStalkerSourceReceipt(receipt(),owner).catalogue.vod[0]?.id).toBe(itemId)
    expect(()=>parseOwnedStalkerSourceReceipt(receipt('pl-other'),owner)).toThrow()
    const wrong=receipt(); const wrongChannel=wrong.source.channels[0]; if(!wrongChannel) throw new Error('Missing fixture channel'); wrongChannel.tvgId='stalker:pl-other/7%2F%27'
    expect(()=>parseOwnedStalkerSourceReceipt(wrong,owner)).toThrow()
    const wrongRole=receipt(); const wrongRoleChannel=wrongRole.source.channels[0]; if(!wrongRoleChannel) throw new Error('Missing fixture channel'); wrongRoleChannel.broadcastRole='radio'
    expect(()=>parseOwnedStalkerSourceReceipt(wrongRole,owner)).toThrow()
    const hidden=receipt()
    expect(()=>parseOwnedStalkerSourceReceipt({...hidden,catalogue:{...hidden.catalogue,mac:'00:00:00:00:00:01'}},owner)).toThrow()
    expect(()=>parseOwnedStalkerSourceReceipt({...hidden,catalogue:{...hidden.catalogue,vod:[{...hidden.catalogue.vod[0],cmd:'provider-command'}]}},owner)).toThrow()
    expect(()=>parseOwnedStalkerSourceReceipt(receipt(owner,0),owner)).toThrow()
  })
  it('admits only exact owner, item, publication and artwork role with matching raw byte limits',async()=>{
    shell.inside=true
    const png=[137,80,78,71,13,10,26,10]
    const raw={ownerId:owner,publication:4,role:'logo',itemId,artwork:{mimeType:'image/png',bytes:png}}
    for(const wrong of [
      {...raw,ownerId:'pl-other'},{...raw,publication:5},{...raw,role:'poster'},{...raw,itemId:'other'},
      {...raw,artwork:{mimeType:'image/svg+xml',bytes:png}},
      {...raw,artwork:{mimeType:'image/png',bytes:Array(2*1024*1024+1).fill(0)}},
    ]) {
      shell.invoke.mockResolvedValueOnce(wrong)
      await expect(loadOwnedStalkerArtwork(owner,4,'logo',itemId)).resolves.toBeNull()
    }
    shell.invoke.mockResolvedValueOnce(raw)
    await expect(loadOwnedStalkerArtwork(owner,4,'logo',itemId)).resolves.toBe('data:image/png;base64,'+Buffer.from(png).toString('base64'))
    expect(shell.invoke).toHaveBeenLastCalledWith('stalker_artwork_saved',{ownerId:owner,publication:4,role:'logo',itemId})
    const larger=Array(2*1024*1024+1).fill(0)
    shell.invoke.mockResolvedValueOnce({...raw,role:'poster',artwork:{mimeType:'image/png',bytes:larger}})
    await expect(loadOwnedStalkerArtwork(owner,4,'poster',itemId)).resolves.toMatch(/^data:image\/png;base64,/)
    shell.invoke.mockResolvedValueOnce({...raw,role:'poster',artwork:{mimeType:'image/png',bytes:Array(4*1024*1024+1).fill(0)}})
    await expect(loadOwnedStalkerArtwork(owner,4,'poster',itemId)).resolves.toBeNull()
  })
  it('requires the current source write lease, explicit MAC for add/reconnect only, and refreshes by durable ID',async()=>{
    shell.inside=true
    const lease=acquireSavedSourceWriteLease()!
    try {
      shell.invoke.mockResolvedValueOnce(receipt())
      await expect(addOwnedStalkerSource(owner,'https://portal.example/c','00:00:00:00:00:01','Fixture A','stalker-add',lease)).resolves.toMatchObject({source:{id:owner}})
      expect(shell.invoke).toHaveBeenLastCalledWith('stalker_add_saved',{ownerId:owner,portalUrl:'https://portal.example/c',mac:'00:00:00:00:00:01',name:'Fixture A',operationId:'stalker-add'})
      shell.invoke.mockResolvedValueOnce(receipt(owner,2))
      await refreshOwnedStalkerSource(owner,'stalker-refresh',lease)
      expect(shell.invoke).toHaveBeenLastCalledWith('stalker_refresh_saved',{ownerId:owner,operationId:'stalker-refresh'})
      shell.invoke.mockResolvedValueOnce(receipt(owner,3))
      await reconnectLegacyStalkerSource(owner,'00:00:00:00:00:01','stalker-legacy',lease)
      expect(shell.invoke).toHaveBeenLastCalledWith('stalker_reconnect_legacy',{ownerId:owner,mac:'00:00:00:00:00:01',operationId:'stalker-legacy'})
      shell.invoke.mockResolvedValueOnce(receipt('pl-other',4))
      await expect(refreshOwnedStalkerSource(owner,'stalker-refresh-2',lease)).rejects.toThrow(/Stalker/)
    } finally { lease.release() }
    shell.invoke.mockClear()
    await expect(refreshOwnedStalkerSource(owner,'stalker-refresh',lease)).rejects.toThrow()
    expect(shell.invoke).not.toHaveBeenCalled()
  })
  it('does not submit a Stalker refresh whose exact caller retired during the actual ordered source lease',async()=>{
    shell.inside=true
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    shell.invoke.mockReturnValueOnce(held)
    const saving=saveSources({sources:[],guides:[],mappings:[]})
    await vi.waitFor(()=>expect(shell.invoke).toHaveBeenCalledTimes(1))
    const lease=acquireSavedSourceWriteLease()!
    let epoch=1
    const admitted=epoch
    try{
      const stale=refreshOwnedStalkerSource(owner,'stalker-held-owner',lease,()=>epoch===admitted)
      expect(shell.invoke.mock.calls.every(([command])=>command!=='stalker_refresh_saved')).toBe(true)
      epoch+=2
      release()
      await saving
      await expect(stale).rejects.toMatchObject({code:'busy',message:'Stalker refresh was not submitted because its originating owner changed.'})
      expect(shell.invoke.mock.calls.every(([command])=>command!=='stalker_refresh_saved')).toBe(true)
      shell.invoke.mockResolvedValueOnce(receipt(owner,2))
      await expect(refreshOwnedStalkerSource(owner,'stalker-fresh-owner',lease,()=>epoch===3)).resolves.toMatchObject({source:{id:owner}})
      expect(shell.invoke).toHaveBeenLastCalledWith('stalker_refresh_saved',{ownerId:owner,operationId:'stalker-fresh-owner'})
    }finally{release();lease.release()}
  })
  it('dispatches exact current typed live/VOD/catch-up, never falls back to a legacy saved portal',async()=>{
    shell.inside=true
    const opened={url:`kstream://localhost/${'0123456789abcdef'.repeat(2)}`,session:3}
    const live=ownedStalkerStreamUrl({ownerId:owner,role:'live',itemId,publication:4})
    const vod=ownedStalkerStreamUrl({ownerId:'pl-other',role:'vod',itemId,publication:5})
    expect(parseOwnedStalkerStreamUrl(live)).toEqual({ownerId:owner,role:'live',itemId,publication:4})
    expect(parseOwnedStalkerStreamUrl(live.replace('%2F','%2f'))).toBeNull()
    expect(parseOwnedStalkerStreamUrl('stalker://raw-command')).toBeNull()
    expect(parseOwnedStalkerStreamUrl(live.split('?')[0]!)).toBeNull()
    shell.invoke.mockResolvedValueOnce(opened)
    await expect(openStream(live)).resolves.toEqual(opened)
    expect(shell.invoke).toHaveBeenLastCalledWith('stalker_open_saved',{ownerId:owner,role:'live',itemId,publication:4})
    shell.invoke.mockRejectedValueOnce({code:'storage',message:'Owner retired'})
    await expect(openStream(vod)).rejects.toMatchObject({code:'storage'})
    expect(shell.invoke.mock.calls.map(([command])=>command)).toEqual(['stalker_open_saved','stalker_open_saved'])
    shell.invoke.mockResolvedValueOnce(opened)
    await expect(openStream(ownedStalkerCatchupUrl(owner,itemId,100,60,4))).resolves.toEqual(opened)
    expect(shell.invoke).toHaveBeenLastCalledWith('stalker_open_catchup_saved',{ownerId:owner,itemId,startTimestamp:100,durationSec:60,publication:4})
    shell.invoke.mockClear()
    await expect(openStream(live+'?raw=bad')).rejects.toThrow()
    expect(shell.invoke).not.toHaveBeenCalled()
  })
  it('rejects another source or retired publication in status and EPG',async()=>{
    shell.inside=true
    shell.invoke.mockResolvedValueOnce({ownerId:'pl-other',status:'ready',publication:2})
    await expect(getOwnedStalkerStatus(owner)).rejects.toThrow()
    shell.invoke.mockResolvedValueOnce({ownerId:owner,status:'reconnect-required'})
    await expect(getOwnedStalkerStatus(owner)).resolves.toEqual({status:'reconnect-required'})
    const entry={id:'programme',channelId:itemId,name:'Exact show',time:'2026-01-01 00:00:00',timeTo:'2026-01-01 01:00:00',duration:3600,desc:null}
    shell.invoke.mockResolvedValueOnce({ownerId:owner,publication:2,entries:[entry]})
    await expect(getOwnedStalkerEpg(owner,itemId,1)).rejects.toThrow()
    shell.invoke.mockResolvedValueOnce({ownerId:owner,publication:2,entries:[{...entry,channelId:'other'}]})
    await expect(getOwnedStalkerEpg(owner,itemId,2)).rejects.toThrow()
    shell.invoke.mockResolvedValueOnce({ownerId:owner,publication:2,entries:[entry]})
    await expect(getOwnedStalkerEpg(owner,itemId,2)).resolves.toEqual([entry])
  })
})

describe('stream session boundary', () => {
  const ok = { url: `kstream://localhost/${'0123456789abcdef'.repeat(2)}`, session: 3 }

  it('accepts only an opaque kstream address and a positive session id', () => {
    const androidOk = { url: `http://kstream.localhost/${'0123456789abcdef'.repeat(2)}`, session: 3 }
    expect(parseOpenedStream({ ...ok, extra: 'https://cdn.example/a.m3u8' })).toEqual(ok)
    expect(parseOpenedStream({ ...androidOk, extra: 'https://cdn.example/a.m3u8' })).toEqual(androidOk)
    expect(parseOpenedStream({ ...ok, format: 'direct' })).toEqual({ ...ok, format: 'direct' })
    expect(parseOpenedStream({ ...ok, format: 'dash' })).toEqual({ ...ok, format: 'dash' })
    expect(parseOpenedStream({ ...ok, format: 'hls' })).toEqual({ ...ok, format: 'hls' })
    for (const bad of [
      null, { ...ok, url: 'https://cdn.example/a.m3u8' }, { ...ok, url: 'kstream://localhost/abc' },
      { ...ok, url: `http://evil.localhost/${'0'.repeat(32)}` },
      { ...ok, url: `https://kstream.localhost/${'0'.repeat(32)}` },
      { ...ok, url: `kstream://localhost/${'A'.repeat(32)}` }, { ...ok, url: `kstream://evil.example/${'0'.repeat(32)}` },
      { ...ok, url: `${ok.url}?u=https://cdn.example` }, { ...ok, session: 0 }, { ...ok, session: 1.5 }, { ...ok, session: '3' },
    ]) expect(() => parseOpenedStream(bad)).toThrow()
  })

  it('calls the Rust commands and surfaces refusals as IngestError', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce(ok)
    await expect(openStream('https://cdn.example/a.m3u8')).resolves.toEqual(ok)
    expect(shell.invoke).toHaveBeenLastCalledWith('open_stream', { url: 'https://cdn.example/a.m3u8' })
    shell.invoke.mockRejectedValueOnce({ code: 'unsupported-stream', message: 'This stream is not HLS.' })
    await expect(openStream('rtmp://x')).rejects.toMatchObject({ name: 'IngestError', code: 'unsupported-stream' })
    shell.invoke.mockResolvedValueOnce(undefined)
    await closeStream(3)
    expect(shell.invoke).toHaveBeenLastCalledWith('close_stream', { session: 3 })
  })

  it('passes custom stream options to Rust open_stream command', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce(ok)
    const opts = { userAgent: 'CustomVLC/3.0', referrer: 'https://ref.example/', headers: { 'X-Auth': '123' } }
    await expect(openStream('https://cdn.example/custom.m3u8', opts)).resolves.toEqual(ok)
    expect(shell.invoke).toHaveBeenLastCalledWith('open_stream', {
      url: 'https://cdn.example/custom.m3u8',
      options: opts,
    })
  })

  it('refuses legacy command-only Stalker playback without reading saved portal credentials or guessing a portal',async()=>{
    shell.inside=true
    const getItem=vi.fn(()=>JSON.stringify([{portalUrl:'https://portal.example/c',mac:'00:11:22:33:44:55'}]))
    vi.stubGlobal('localStorage',{getItem})
    await expect(openStream('stalker://create_link?cmd=live')).rejects.toMatchObject({code:'storage'})
    await expect(openStream('stalker-vod://old-command')).rejects.toMatchObject({code:'storage'})
    await expect(openStream('stalker-catchup://archive?cmd=old')).rejects.toMatchObject({code:'storage'})
    expect(getItem).not.toHaveBeenCalled()
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('sends stream commands one at a time, so the session Rust keeps is the last one asked for', async () => {
    shell.inside = true
    let finishFirst!: (v: unknown) => void
    shell.invoke.mockImplementationOnce(() => new Promise((r) => { finishFirst = r })).mockResolvedValueOnce({ ...ok, session: 4 }).mockResolvedValueOnce(undefined)
    const first = openStream('https://cdn.example/one.m3u8')
    const second = openStream('https://cdn.example/two.m3u8')
    const close = closeStream(3)
    await Promise.resolve(); await Promise.resolve()
    expect(shell.invoke).toHaveBeenCalledTimes(1) // the second open waits for the first to finish
    finishFirst(ok)
    await expect(first).resolves.toEqual(ok)
    await expect(second).resolves.toEqual({ ...ok, session: 4 })
    await close
    expect(shell.invoke.mock.calls.map((c) => c[0])).toEqual(['open_stream', 'open_stream', 'close_stream'])
  })

  it('a failed command does not block the ones after it', async () => {
    shell.inside = true
    shell.invoke.mockRejectedValueOnce({ code: 'network', message: 'x' }).mockResolvedValueOnce(ok)
    await expect(openStream('https://cdn.example/one.m3u8')).rejects.toMatchObject({ code: 'network' })
    await expect(openStream('https://cdn.example/two.m3u8')).resolves.toEqual(ok)
  })

  it('does nothing outside the native shell', async () => {
    await expect(openStream('https://cdn.example/a.m3u8')).resolves.toBeNull()
    await closeStream(3)
    expect(shell.invoke).not.toHaveBeenCalled()
  })
})

describe('saved sources boundary', () => {
  const empty: SavedState = { sources: [], guides: [], mappings: [] }
  const guide: SavedGuide = {
    id: 'gd-g1', name: 'Guide', origin: 'url', url: 'https://guides.example/epg.xml.gz?token=GUIDETOKEN', label: 'https://guides.example/…',
    addedAt: 1000, lastSuccess: null, playlists: ['pl-a1'],
  }
  const mapping: SavedMapping = { channel: 'pl-a1~tvg_3a_one', guide: 'gd-g1', xmltvId: 'One.uk' }
  const saved: SavedSource = {
    id: 'pl-a1', name: 'My lineup', origin: 'url', url: 'https://playlists.example/get.php?token=SECRET123', label: 'https://playlists.example/…',
    addedAt: 1000, lastSuccess: 2000, skipped: 0, duplicates: 1,
    channels: [{ key: 'tvg:one', tvgId: 'one', name: 'One', group: 'News', chno: 7 }, { key: 'name:00ff', tvgId: null, name: 'Two', group: null, chno: null }],
  }

  it('accepts what Rust saves and drops unknown fields', () => {
    expect(parseSavedSource({ ...saved, streamUrl: 'x', channels: saved.channels.map((c) => ({ ...c, streamUrl: 'x' })) })).toEqual(saved)
    expect(parseSavedSource({ ...saved, origin: 'file', url: null, label: 'f.m3u' }).url).toBeNull()
  })

  it('retains only explicit supported broadcast declaration on the metadata-only saved boundary', () => {
    const channelSecret = 'PRIVATE_CHANNEL_STREAM_987'
    const value = { ...saved, channels: [{ ...saved.channels[0], broadcastRole: 'radio', streamUrl: 'https://private.example/live?token=' + channelSecret }] }
    const parsed = parseSavedSource(value)
    expect(parsed.channels[0]).toEqual({ ...saved.channels[0], broadcastRole: 'radio' })
    expect(parsed.channels[0]).not.toHaveProperty('streamUrl')
    expect(JSON.stringify(parsed)).not.toContain(channelSecret)
    // The independently authorized playlist endpoint must remain exact for refresh.
    expect(parsed.url).toBe(saved.url)
    expect(() => parseSavedSource({ ...value, channels: [{ ...value.channels[0], broadcastRole: 'movie' }] })).toThrow()
  })

  it('rejects malformed saved data', () => {
    for (const bad of [
      null, { ...saved, id: '../x' }, { ...saved, origin: 'url', url: null }, { ...saved, origin: 'file', url: 'https://x' }, { ...saved, origin: 'ftp' },
      { ...saved, addedAt: -1 }, { ...saved, lastSuccess: 'yesterday' }, { ...saved, channels: [{ ...saved.channels[0], chno: 0 }] },
      { ...saved, channels: [{ ...saved.channels[0], name: '' }] }, { ...saved, channels: 'many' },
    ]) expect(() => parseSavedSource(bad)).toThrow()
  })

  it('loads through Rust, validating the notice too', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({ sources: [saved], guides: [guide], mappings: [mapping], notice: 'recovered' })
    await expect(loadSources()).resolves.toEqual({ sources: [saved], guides: [guide], mappings: [mapping], notice: 'recovered' })
    shell.invoke.mockResolvedValueOnce({ sources: [saved], guides: [], mappings: [], notice: 'wiped' })
    await expect(loadSources()).rejects.toThrow()
    shell.invoke.mockResolvedValueOnce({ sources: [saved], notice: null })
    await expect(loadSources()).rejects.toThrow()
  })

  it('keeps startup guide-cleanup status separate from the verified saved source document', async () => {
    shell.inside = true
    const receipt = { sources: [saved], guides: [guide], mappings: [mapping], notice: null }
    shell.invoke.mockResolvedValueOnce({ ...receipt, guideCleanupPending: true })
    await expect(loadSources()).resolves.toEqual({ ...receipt, guideCleanupPending: true })
    shell.invoke.mockResolvedValueOnce({ ...receipt, guideCleanupPending: 'false' })
    await expect(loadSources()).rejects.toThrow(/guide cleanup/)
    shell.invoke.mockResolvedValueOnce(receipt)
    await expect(loadSources({ receiptOnly: true })).resolves.toEqual(receipt)
  })

  it('uses the side-effect-free receipt command and serially reserves source writes', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({ sources: [saved], guides: [], mappings: [], notice: null })
    await expect(loadSources({receiptOnly:true})).resolves.toMatchObject({sources:[saved]})
    expect(shell.invoke).toHaveBeenLastCalledWith('read_saved_sources_receipt')
    shell.invoke.mockResolvedValueOnce({ sources: [saved], guides: [], mappings: [], notice: null })
    await expect(loadSources({receiptOnly:true,sourceOperation:true})).resolves.toMatchObject({sources:[saved]})
    expect(shell.invoke).toHaveBeenLastCalledWith('read_saved_sources_receipt',{sourceOperation:true})
    const lease=acquireSavedSourceWriteLease()
    expect(lease).not.toBeNull()
    try{
      await lease!.ready
      await expect(saveSources(empty)).rejects.toThrow(/restoration owns the writer/)
      expect(acquireSavedSourceWriteLease()).toBeNull()
      shell.invoke.mockResolvedValueOnce(undefined)
      await saveSources(empty,lease!)
      expect(shell.invoke).toHaveBeenLastCalledWith('save_sources',{saved:empty,replaceGuideDefinitions:'restore'})
    }finally{lease!.release()}
    shell.invoke.mockResolvedValueOnce(undefined)
    await expect(saveSources(empty)).resolves.toBeUndefined()
  })

  it('sends an exact typed conditional source preimage only on a checked write', async () => {
    shell.inside = true
    const expected={...empty,sources:[saved]}
    const next={...expected,guides:[guide]}
    await expect(saveSources(next,undefined,false,expected)).rejects.toMatchObject({code:'storage'})
    expect(shell.invoke).not.toHaveBeenCalled()
    shell.invoke.mockResolvedValueOnce(null)
    await saveSources(next,undefined,true,expected)
    expect(shell.invoke).toHaveBeenLastCalledWith('save_sources',{saved:next,checked:true,expected})
  })

  it('saves in order, and surfaces refusals as IngestError', async () => {
    shell.inside = true
    let finishFirst!: (v: unknown) => void
    shell.invoke.mockImplementationOnce(() => new Promise((r) => { finishFirst = r })).mockResolvedValueOnce(undefined)
    const first = saveSources(empty)
    const second = saveSources({ ...empty, sources: [saved] })
    await Promise.resolve(); await Promise.resolve()
    expect(shell.invoke).toHaveBeenCalledTimes(1)
    finishFirst(undefined)
    await first; await second
    expect(shell.invoke.mock.calls.map((c) => c[1])).toEqual([{ saved: empty }, { saved: { ...empty, sources: [saved] } }])
    shell.invoke.mockRejectedValueOnce({ code: 'storage', message: 'Kinora could not save your sources.' })
    await expect(saveSources(empty)).rejects.toMatchObject({ code: 'storage' })
  })

  it('does nothing outside the native shell', async () => {
    await expect(loadSources()).resolves.toBeNull()
    await saveSources(empty)
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('accepts saved guides and matches, and rejects malformed ones', () => {
    expect(parseSavedGuide({ ...guide, extra: 1 })).toEqual(guide)
    expect(parseSavedMapping(mapping)).toEqual(mapping)
    for (const bad of [
      null, { ...guide, id: 'pl-a1' }, { ...guide, id: 'gd-../x' }, { ...guide, origin: 'file' }, { ...guide, playlists: 'pl-a1' },
      { ...guide, playlists: [''] }, { ...guide, addedAt: Number.NaN },
    ]) expect(() => parseSavedGuide(bad)).toThrow()
    for (const bad of [null, { ...mapping, xmltvId: '' }, { ...mapping, channel: 3 }]) expect(() => parseSavedMapping(bad)).toThrow()
  })
})

describe('guide boundary', () => {
  const summary = { publication: 'a'.repeat(32), channels: 2, programmes: 3, first: 1000, last: 9000, fetchedAt: 500, skipped: 1, duplicates: 0, warnings: ['1 programme had no title and was skipped.'] }
  const programme = { channel: 'One.uk', start: 1000, stop: 2000, stopEstimated: false, title: 'News', subtitle: null, desc: 'Text', category: 'News', episode: null, icon: null }

  it('validates guide summaries', () => {
    expect(parseGuideSummary(summary)).toEqual(summary)
    expect(parseGuideSummary({ ...summary, first: null, last: null })).toMatchObject({ first: null })
    for (const bad of [null, { ...summary, programmes: -1 }, { ...summary, fetchedAt: 'now' }, { ...summary, warnings: [1] }]) expect(() => parseGuideSummary(bad)).toThrow()
  })

  it('requires a publication for fresh and restored XMLTV data, including an empty guide', async () => {
    shell.inside = true
    const { publication, ...unbound } = summary
    const empty = { ...unbound, programmes: 0, first: null, last: null }
    const file = new File(['<tv><channel id="one"/></tv>'], 'guide.xml')
    for (const read of [
      () => fetchGuide('gd-a', 'https://guide.example/guide.xml', undefined, 10),
      () => readGuideFile('gd-a', file, 10),
      () => loadGuide('gd-a'),
    ]) {
      shell.invoke.mockResolvedValueOnce(unbound).mockResolvedValueOnce(empty).mockResolvedValueOnce({ ...empty, publication })
      await expect(read()).rejects.toMatchObject({ code: 'storage' })
      await expect(read()).rejects.toMatchObject({ code: 'storage' })
      await expect(read()).resolves.toEqual({ ...empty, publication })
    }
  })

  it('requires a checked guide save in the native shell and rejects non-add replies', async () => {
    const expected: SavedState = { sources: [], guides: [], mappings: [] }
    const guide: SavedGuide = { id: 'gd-a', name: 'Guide', origin: 'file', url: null, label: 'guide.xml', addedAt: 1, lastSuccess: 1, playlists: [] }
    const next = { ...expected, guides: [guide] }
    const proof = { id: guide.id, publication: summary.publication }
    const add = () => saveSources(next, undefined, true, expected, proof)
    shell.inside = false
    await expect(add()).rejects.toMatchObject({ code: 'storage' })
    shell.inside = true
    await expect(saveSources(next, undefined, true, undefined, proof)).rejects.toMatchObject({ code: 'storage' })
    await expect(saveSources(next, undefined, true, expected, { ...proof, publication: '' })).rejects.toMatchObject({ code: 'storage' })
    expect(shell.invoke).not.toHaveBeenCalled()
    for (const reply of [false, undefined, 'removed', 'cache-pending']) {
      shell.invoke.mockResolvedValueOnce(reply)
      await expect(add()).rejects.toMatchObject({ code: 'storage' })
    }
    shell.invoke.mockResolvedValueOnce(null)
    await expect(add()).resolves.toBeUndefined()
    expect(shell.invoke).toHaveBeenLastCalledWith('save_sources', { saved: next, checked: true, expected, guidePreview: proof })
  })

  it('binds a channel index read to the requested publication without falling back on failure', async () => {
    shell.inside = true
    const publication = 'a'.repeat(32)
    shell.invoke.mockRejectedValueOnce(new Error('retired native detail')).mockResolvedValueOnce([])
    await expect(guideChannels('gd-a', publication)).rejects.toThrow('Guide channels are unavailable.')
    expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('guide_channels', { id: 'gd-a', publication })
    await expect(guideChannels('gd-a', 'bad')).rejects.toThrow()
    expect(shell.invoke).toHaveBeenCalledTimes(1)
    await expect(guideChannels('gd-a')).resolves.toEqual([])
    expect(shell.invoke).toHaveBeenLastCalledWith('guide_channels', { id: 'gd-a' })
  })

  it('rejects artwork from a different guide publication while retaining a valid sibling', () => {
    const publication = 'a'.repeat(32)
    const origin = { guide: 'gd-a', channel: programme.channel, start: programme.start, stop: programme.stop,
      role: 'programme-icon', publication: 'b'.repeat(32), urlDigest: 'c'.repeat(64) }
    const answer = { guide: 'gd-a', loaded: true, publication, matches: [{ id: 'one', channel: programme.channel }],
      programmes: [{ ...programme, icon: 'https://images.example/icon.png', artworkOrigin: origin }] }
    const sibling = { guide: 'gd-b', loaded: true, publication: 'd'.repeat(32), matches: [], programmes: [] }
    const owners = new Map([['gd-a', publication], ['gd-b', sibling.publication]])
    expect(parseGuideAnswers([answer, sibling], owners)).toEqual([
      { guide: 'gd-a', loaded: false, matches: [], programmes: [] },
      { guide: 'gd-b', loaded: true, matches: [], programmes: [] },
    ])
    const current = { ...answer, programmes: [{ ...answer.programmes[0], artworkOrigin: { ...origin, publication } }] }
    expect(parseGuideAnswers([current], owners)[0]?.programmes[0]?.artworkOrigin?.publication).toBe(publication)
  })

  it('requires the selected day publication before accepting a listing or a confirmed empty answer', async () => {
    shell.inside = true
    const token = 'a'.repeat(32)
    const current = { guide: 'gd-a', loaded: true, matches: [{ id: 'one', channel: 'One.uk' }], programmes: [] }
    const sibling = { ...current, guide: 'gd-b', publication: 'b'.repeat(32), programmes: [programme] }
    const queries = [current, sibling].map(({ guide }) => ({ guide, ids: ['one'] }))
    const owners = new Map([[current.guide, token], [sibling.guide, sibling.publication]])
    for (const publication of [undefined, 'invalid', 'c'.repeat(32)]) {
      shell.invoke.mockResolvedValueOnce([{ ...current, publication }, sibling])
      const rows = await guideProgrammes(queries, 0, 3000, owners)
      expect(rows?.[0]).toEqual({ guide: current.guide, loaded: false, matches: [], programmes: [] })
      expect(rows?.[1]).toMatchObject({ loaded: true, programmes: [{ title: 'News' }] })
    }
    shell.invoke.mockResolvedValueOnce([{ ...current, publication: token }])
    await expect(guideProgrammes(queries, 0, 3000, owners)).resolves.toEqual([current])
    owners.delete(current.guide)
    shell.invoke.mockResolvedValueOnce([{ ...current, publication: token, programmes: [programme] }])
    await expect(guideProgrammes(queries, 0, 3000, owners)).resolves.toEqual([
      { guide: current.guide, loaded: false, matches: [], programmes: [] },
    ])
  })

  it('validates programme answers', () => {
    const answer = { guide: 'gd-a', loaded: true, matches: [{ id: 'one.uk', channel: 'One.uk' }, { id: 'x', channel: null }], programmes: [programme] }
    expect(parseGuideAnswers([answer])).toEqual([{
      ...answer,
      programmes: [{ ...programme, credits: null, isNew: undefined, isRepeat: undefined, rating: null, ratingSystem: null }],
    }])
    expect(parseGuideAnswers([{...answer, programmes:[{...programme,rating:'15',ratingSystem:'BBFC'}]}])[0]?.programmes[0]).toMatchObject({rating:'15',ratingSystem:'BBFC'})
    expect(parseGuideAnswers([{...answer, programmes:[{...programme,rating:'15'}]}])[0]?.programmes[0]).toMatchObject({rating:'15',ratingSystem:'unknown'})
    for (const bad of [
      { ...answer, loaded: 'yes' }, { ...answer, matches: [{ id: '', channel: null }] }, { ...answer, programmes: [{ ...programme, stop: 1000 }] },
      { ...answer, programmes: [{ ...programme, title: '' }] }, { ...answer, programmes: [{ ...programme, stopEstimated: 1 }] },
    ]) expect(() => parseGuideAnswers([bad])).toThrow()
    expect(() => parseGuideAnswers({})).toThrow()
  })

  it('retains the ordered exact source rating pairs and rejects contradictory native lists', () => {
    const parse = (extra: Record<string, unknown>) => parseGuideAnswers([{guide:'gd-a',loaded:true,matches:[],programmes:[{...programme,...extra}]}])[0]!.programmes[0]!
    const ratings = [{ value:'15', system:'BBFC' },{ value:'PG-13',system:'MPAA' },{value:'TV-14',system:'US TV Parental Guidelines'}]
    expect(parse({rating:'15',ratingSystem:'BBFC',ratings}).ratings).toEqual(ratings)
    expect(parse({rating:null,ratingSystem:null,ratings:[]}).ratings).toEqual([])
    expect(parse({rating:'15'})).not.toHaveProperty('ratings')
    expect(parse({rating:'15'}).ratingSystem).toBe('unknown')
    const exact='x'.repeat(32)
    expect(parse({rating:exact,ratingSystem:'Fixture',ratings:[{value:exact,system:'Fixture'}]}).ratings).toEqual([{value:exact,system:'Fixture'}])
    for (const extra of [
      {rating:'15',ratingSystem:'BBFC',ratings:null},
      {rating:'15',ratingSystem:'BBFC',ratings:[]},
      {rating:'15',ratingSystem:'MPAA',ratings},
      {rating:'15',ratingSystem:'BBFC',ratings:[ratings[0],ratings[0]]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,{value:'PG',system:'MPAA',extra:true}]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,{value:'',system:'MPAA'}]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,{value:'18',system:'   '}]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,{value:'18',system:'bad\u0000system'}]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,{value:'PG\ufeff13',system:'MPAA'}]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,{value:'x'.repeat(32)+' x',system:'MPAA'}]},
      {rating:'15',ratingSystem:'BBFC',ratings:[...ratings,...Array.from({length:6},(_,i)=>({value:String(i),system:'MPAA'}))]},
    ]) expect(()=>parse(extra)).toThrow(/programme ratings/)
  })

  it('sends guide files as raw bytes with the id in a header, never a path', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce(summary)
    const file = new File([new Uint8Array([0x1f, 0x8b, 1, 2])], '/home/alice/epg.xml.gz')
    await expect(readGuideFile('gd-a', file)).resolves.toEqual(summary)
    const [command, body, options] = shell.invoke.mock.calls[0] ?? []
    expect(command).toBe('import_guide_file')
    expect(body).toBeInstanceOf(Uint8Array)
    expect([...(body as Uint8Array)]).toEqual([0x1f, 0x8b, 1, 2])
    expect(options).toEqual({ headers: { 'x-guide-id': 'gd-a' } })
    expect(JSON.stringify(shell.invoke.mock.calls)).not.toContain('alice')
  })

  it('sends exact saved-owner identity only for refresh and refuses an unidentifiable native discard', async () => {
    shell.inside = true
    const publication='a'.repeat(32)
    shell.invoke.mockResolvedValueOnce({...summary,publication})
    await expect(fetchGuide('gd-a','https://guides.example/epg.xml',undefined,1000)).resolves.toMatchObject({publication})
    expect(shell.invoke).toHaveBeenLastCalledWith('fetch_guide',{id:'gd-a',url:'https://guides.example/epg.xml',savedOwnerAddedAt:1000},undefined)
    shell.invoke.mockResolvedValueOnce({...summary,publication})
    const file=new File(['<tv/>'],'owned.xml')
    await readGuideFile('gd-a',file,1000)
    expect(shell.invoke).toHaveBeenLastCalledWith('import_guide_file',expect.any(Uint8Array),{headers:{'x-guide-id':'gd-a','x-guide-owner-added-at':'1000'}})
    const before=shell.invoke.mock.calls.length
    await expect(removeGuide('gd-a')).rejects.toMatchObject({code:'storage'})
    expect(shell.invoke).toHaveBeenCalledTimes(before)
    shell.invoke.mockResolvedValueOnce(undefined)
    await removeGuide('gd-a',publication)
    expect(shell.invoke).toHaveBeenLastCalledWith('remove_guide',{id:'gd-a',publication})
  })

  it('does not submit held file bytes across an owner retirement and admits a fresh saved owner', async () => {
    shell.inside=true
    const file=new File(['<tv/>'],'owned.xml')
    let release!:(value:ArrayBuffer)=>void
    file.arrayBuffer=()=>new Promise(resolve=>{release=resolve})
    let epoch=1
    const admittedEpoch=epoch
    const held=readGuideFile('gd-a',file,1000,()=>epoch===admittedEpoch)
    expect(shell.invoke).not.toHaveBeenCalled()
    epoch+=2 // Same visible owner has returned, but this admission is retired.
    release(new Uint8Array([1,2]).buffer)
    await expect(held).rejects.toBeInstanceOf(GuideFileAdmissionRetired)
    expect(shell.invoke).not.toHaveBeenCalled()
    shell.invoke.mockResolvedValueOnce(summary)
    const fresh=new File(['<tv/>'],'fresh.xml')
    await expect(readGuideFile('gd-a',fresh,1000,()=>epoch===3)).resolves.toEqual(summary)
    expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('import_guide_file',expect.any(Uint8Array),{headers:{'x-guide-id':'gd-a','x-guide-owner-added-at':'1000'}})
  })

  it('refuses oversized guide files before reading them', async () => {
    shell.inside = true
    const big = new File([], 'big.xml')
    Object.defineProperty(big, 'size', { value: MAX_GUIDE_BYTES + 1 })
    big.arrayBuffer = () => { throw new Error('the file must not be read') }
    await expect(readGuideFile('gd-a', big)).rejects.toMatchObject({ code: 'too-large' })
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('maps guide errors and returns null for nothing held', async () => {
    shell.inside = true
    shell.invoke.mockRejectedValueOnce({ code: 'not-guide', message: 'This is XML, but not an XMLTV guide (it does not start with <tv>).' })
    await expect(fetchGuide('gd-a', 'https://guides.example/epg.xml')).rejects.toMatchObject({ code: 'not-guide' })
    shell.invoke.mockResolvedValueOnce(null)
    await expect(loadGuide('gd-a')).resolves.toBeNull()
  })

  it('does nothing outside the native shell', async () => {
    await expect(fetchGuide('gd-a', 'https://guides.example/epg.xml')).resolves.toBeNull()
    await expect(guideProgrammes([], 0, 1)).resolves.toBeNull()
    await expect(guideChannels('gd-a')).resolves.toEqual([])
    await removeGuide('gd-a')
    expect(shell.invoke).not.toHaveBeenCalled()
  })
})

describe('source index boundary', () => {
  const sampleReport = {
    sourceUrl: 'https://github.com/example/playlists',
    resolvedUrl: 'https://raw.githubusercontent.com/example/playlists/main/README.md',
    title: 'Community Index',
    fetchedAt: 1000,
    skipped: 1,
    entries: [
      {
        id: 'idx-0',
        name: 'United Kingdom',
        url: 'https://lists.example.com/uk.m3u',
        kind: 'playlist',
        category: 'Countries',
        country: 'UK',
        channels: 12,
      },
    ],
  }

  it('fetches user-supplied source indexes through Rust and maps refusals', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce(sampleReport)
    await expect(fetchSourceIndex('https://github.com/example/playlists')).resolves.toEqual(sampleReport)
    expect(shell.invoke).toHaveBeenCalledWith('fetch_source_index', { url: 'https://github.com/example/playlists' })

    shell.invoke.mockResolvedValueOnce(sampleReport)
    await fetchSourceIndex('https://github.com/example/playlists', 'index-setup-2')
    expect(shell.invoke).toHaveBeenLastCalledWith('fetch_source_index', { url: 'https://github.com/example/playlists', operationId: 'index-setup-2' })

    shell.invoke.mockRejectedValueOnce({ code: 'not-catalogue', message: 'No valid .m3u, .m3u8, or XMLTV guide links were found at this index address.' })
    await expect(fetchSourceIndex('https://example.com/empty.md')).rejects.toMatchObject({ code: 'not-catalogue' })
  })

  it('does nothing outside the native shell', async () => {
    await expect(fetchSourceIndex('https://github.com/example/playlists')).resolves.toBeNull()
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('rechecks the exact owner lease inside the serialized source-index save queue', async () => {
    shell.inside = true
    let releaseFirst!: () => void
    shell.invoke.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseFirst = resolve }))
    const first = saveSourceIndexes([], () => true)
    await vi.waitFor(() => expect(shell.invoke).toHaveBeenCalledTimes(1))

    let current = true
    const queued = saveSourceIndexes([], () => current)
    current = false
    releaseFirst()
    await expect(first).resolves.toBe(true)
    await expect(queued).resolves.toBe(false)
    expect(shell.invoke).toHaveBeenCalledTimes(1)
  })

  it('serializes owner B snapshot reads behind an admitted owner A save before B merges and saves', async () => {
    shell.inside = true
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const entry = {
      id: 'entry-fixture', name: 'Fixture playlist', url: 'https://lists.example.com/fixture.m3u',
      kind: 'playlist' as const, category: 'Fixture', country: null, channels: 1,
    }
    const savedA: SavedSourceIndex = {
      id: 'sidx-a', sourceUrl: 'https://a.example/index.json', resolvedUrl: 'https://a.example/index.json',
      title: 'Owner A index', fetchedAt: 1000, skipped: 0, entries: [entry],
    }
    const savedB: SavedSourceIndex = {
      id: 'sidx-b', sourceUrl: 'https://b.example/index.json', resolvedUrl: 'https://b.example/index.json',
      title: 'Owner B index', fetchedAt: 2000, skipped: 0, entries: [entry],
    }
    let releaseA = () => {}
    let holdFirstMatchingSave = true
    let durable: SavedSourceIndex[] = []
    shell.invoke.mockImplementation(async (command, args) => {
      if (command === 'save_source_indexes') {
        const indexes = (args as { indexes: SavedSourceIndex[] }).indexes
        if (holdFirstMatchingSave && indexes.some(index => index.id === savedA.id)) {
          holdFirstMatchingSave = false
          await new Promise<void>(resolve => { releaseA = resolve })
        }
        durable = structuredClone(indexes)
        return undefined
      }
      if (command === 'load_source_indexes') return structuredClone(durable)
      throw new Error(`Unexpected source-index command: ${String(command)}`)
    })

    const ownerASave = saveSourceIndexes([savedA])
    let ownerBLoad: Promise<SavedSourceIndex[] | null> | null = null
    try {
      await vi.waitFor(() => expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('save_source_indexes', { indexes: [savedA] }))
      ownerBLoad = loadSourceIndexes()
      expect(shell.invoke).toHaveBeenCalledTimes(1)
      releaseA()
      await expect(ownerASave).resolves.toBe(true)
      const ownerBSnapshot = await ownerBLoad
      expect(ownerBSnapshot).toEqual([savedA])
      if (!ownerBSnapshot) throw new Error('Owner B did not receive a native source-index snapshot.')
      expect(shell.invoke.mock.calls.map(([command]) => command)).toEqual(['save_source_indexes', 'load_source_indexes'])

      await expect(saveSourceIndexes([...ownerBSnapshot, savedB])).resolves.toBe(true)
    } finally {
      releaseA()
      await ownerASave.catch(() => undefined)
      if (ownerBLoad) await ownerBLoad.catch(() => undefined)
    }
    expect(durable.map(index => index.id)).toEqual(['sidx-a', 'sidx-b'])
  })

  it.each(['load', 'migration', 'save'])('refuses ambiguous source index IDs on %s without mutating either store', async (path) => {
    shell.inside = true
    const first: SavedSourceIndex = {
      id: 'sidx-shared', sourceUrl: 'https://a.example/index.json', resolvedUrl: 'https://a.example/index.json',
      title: 'Index A', fetchedAt: 1000, skipped: 0, entries: [],
    }
    const second = { ...first, title: 'Index B', sourceUrl: 'https://b.example/index.json', resolvedUrl: 'https://b.example/index.json' }
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => path === 'migration' ? JSON.stringify([second]) : null, removeItem })
    if (path !== 'save') shell.invoke.mockResolvedValueOnce(path === 'load' ? [first, second] : [first])
    const operation = path === 'save' ? saveSourceIndexes([first, second]) : loadSourceIndexes()
    await expect(operation).rejects.toMatchObject({ code: 'not-catalogue' })
    expect(shell.invoke.mock.calls.map(([name]) => name)).toEqual(path === 'save' ? [] : ['load_source_indexes'])
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('keeps case-sensitive URLs separate but rejects ambiguous trimmed refresh targets on load and save', async () => {
    shell.inside = true
    vi.stubGlobal('localStorage', { getItem: () => null })
    const first: SavedSourceIndex = {
      id: 'sidx-first', sourceUrl: 'https://a.example/Index.json', resolvedUrl: 'https://a.example/Index.json',
      title: 'Index A', fetchedAt: 1000, skipped: 0, entries: [],
    }
    const second = { ...first, id: 'sidx-second', sourceUrl: 'https://a.example/index.json' }
    const collision = { ...second, sourceUrl: first.sourceUrl + ' ' }
    shell.invoke.mockResolvedValueOnce([first, second]).mockResolvedValueOnce([first, collision])
    await expect(loadSourceIndexes()).resolves.toEqual([first, second])
    await expect(loadSourceIndexes()).rejects.toMatchObject({ code: 'not-catalogue' })
    await expect(saveSourceIndexes([first, collision])).rejects.toMatchObject({ code: 'not-catalogue' })
    expect(shell.invoke.mock.calls.map(([name]) => name)).toEqual(['load_source_indexes', 'load_source_indexes'])
  })

  it('preserves replacement legacy bytes when a native migration is already dispatched', async () => {
    shell.inside = true
    let legacy = '[]'
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => legacy, removeItem })
    shell.invoke.mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      legacy = '[{"id":"new-owner"}]'
    })
    await expect(loadSourceIndexes(() => true)).resolves.toEqual([])
    expect(shell.invoke).toHaveBeenLastCalledWith('save_source_indexes', { indexes: [] })
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('does not run the legacy index migration when the current owner lease is denied', async () => {
    shell.inside = true
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'kinora.source_indexes.v1' ? 'legacy-bytes' : null, removeItem })
    shell.invoke.mockResolvedValueOnce([])
    await expect(loadSourceIndexes(() => false)).resolves.toEqual([])
    expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('load_source_indexes')
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('does not migrate legacy bytes when the owner load is superseded before its snapshot returns', async () => {
    shell.inside = true
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => 'legacy-bytes', removeItem })
    let resolveLoad!: (value: unknown) => void
    shell.invoke.mockImplementationOnce(() => new Promise(resolve => { resolveLoad = resolve }))
    let current = true
    const loading = loadSourceIndexes(() => current)
    await vi.waitFor(() => expect(shell.invoke).toHaveBeenCalledExactlyOnceWith('load_source_indexes'))
    current = false
    resolveLoad([])
    await expect(loading).resolves.toEqual([])
    expect(shell.invoke).toHaveBeenCalledTimes(1)
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('rejects malformed nested entries and invalid source index timestamps at load time', async () => {
    shell.inside = true
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const saved = {
      id: 'saved-1',
      sourceUrl: 'https://github.com/example/playlists',
      resolvedUrl: 'https://raw.githubusercontent.com/example/playlists/main/README.md',
      title: 'Community Index',
      fetchedAt: 1000,
      skipped: 0,
      entries: [sampleReport.entries[0]],
    }
    shell.invoke.mockResolvedValueOnce([saved])
    await expect(loadSourceIndexes()).resolves.toEqual([saved])

    shell.invoke.mockResolvedValueOnce([{ ...saved, fetchedAt: Number.POSITIVE_INFINITY }])
    await expect(loadSourceIndexes()).rejects.toMatchObject({ code: 'not-catalogue' })

    shell.invoke.mockResolvedValueOnce([{ ...saved, entries: [{ ...sampleReport.entries[0], name: {} }] }])
    await expect(loadSourceIndexes()).rejects.toMatchObject({ code: 'not-catalogue' })
  })

  it('parses valid connection test results and validates categories', () => {
    const rawSuccess = {
      ok: true,
      status: 200,
      host: 'iptv.example.com',
      roundTripMs: 42,
      message: 'Host reachable (HTTP 200 OK, 42ms)',
      category: 'success',
    }
    expect(parseConnectionTestResult(rawSuccess)).toEqual(rawSuccess)

    const rawBlocked = {
      ok: false,
      status: null,
      host: '127.0.0.1',
      roundTripMs: 1,
      message: '127.0.0.1 is a prohibited local address.',
      category: 'security-blocked',
    }
    expect(parseConnectionTestResult(rawBlocked)).toEqual(rawBlocked)

    // Unrecognised category falls back to 'unknown'
    const unknownCat = { ...rawSuccess, category: 'nonexistent-category' }
    expect(parseConnectionTestResult(unknownCat).category).toBe('unknown')

    // Malformed input throws
    expect(() => parseConnectionTestResult(null)).toThrow()
    expect(() => parseConnectionTestResult('not-an-object')).toThrow()
  })

  it('runs testSourceConnection via invoke when inside Tauri', async () => {
    shell.inside = true
    const expected: ConnectionTestResult = {
      ok: true,
      status: 200,
      host: 'iptv.example.com',
      roundTripMs: 55,
      message: 'Host reachable (HTTP 200 OK, 55ms)',
      category: 'success',
    }
    shell.invoke.mockResolvedValueOnce(expected)

    const res = await testSourceConnection('https://iptv.example.com/playlist.m3u')
    expect(res).toEqual(expected)
    expect(shell.invoke).toHaveBeenCalledWith('test_source_connection', { url: 'https://iptv.example.com/playlist.m3u' })
  })

  it('testSourceConnection returns null outside Tauri', async () => {
    const res = await testSourceConnection('https://iptv.example.com/playlist.m3u')
    expect(res).toBeNull()
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('parses stored PBKDF2 PIN objects and validates structure', () => {
    const valid: StoredPinV2 = {
      algorithm: 'pbkdf2-sha256',
      salt: '0123456789abcdef0123456789abcdef',
      hash: 'a'.repeat(64),
      iterations: 100000,
      version: 2,
    }
    expect(parseStoredPin(valid)).toEqual(valid)
    expect(() => parseStoredPin(null)).toThrow()
    expect(() => parseStoredPin({ ...valid, version: 1 })).toThrow()
    expect(() => parseStoredPin({ ...valid, iterations: '100000' })).toThrow()
    for (const malformed of [{...valid,algorithm:'sha256'},{...valid,salt:'ab'},{...valid,salt:valid.salt+'a'},{...valid,salt:valid.salt+valid.salt},{...valid,salt:valid.salt+'\n'},{...valid,hash:'zz'.repeat(32)},{...valid,hash:valid.hash+'\n'},{...valid,iterations:99999},{...valid,iterations:100001.5},{...valid,iterations:1_000_001}]) expect(()=>parseStoredPin(malformed)).toThrow()
  })

  it('parses PIN verification results with optional upgraded PIN', () => {
    const resWithoutUpgrade: VerifyPinResult = { valid: true, upgradedPin: null }
    expect(parseVerifyPinResult(resWithoutUpgrade)).toEqual(resWithoutUpgrade)

    const upgraded: StoredPinV2 = {
      algorithm: 'pbkdf2-sha256',
      salt: '0123456789abcdef0123456789abcdef',
      hash: 'b'.repeat(64),
      iterations: 100000,
      version: 2,
    }
    const resWithUpgrade = { valid: true, upgradedPin: upgraded }
    expect(parseVerifyPinResult(resWithUpgrade)).toEqual(resWithUpgrade)
    expect(() => parseVerifyPinResult(null)).toThrow()
    expect(() => parseVerifyPinResult({ valid: 'true' })).toThrow()
    expect(() => parseVerifyPinResult({valid:true})).toThrow()
    expect(() => parseVerifyPinResult({valid:false,upgradedPin:upgraded})).toThrow(); expect(() => parseVerifyPinResult({valid:true,upgradedPin:{...upgraded,salt:upgraded.salt+'\n'}})).toThrow()
  })

  it('interacts with hashParentalPin and verifyParentalPin over IPC', async () => {
    shell.inside = true
    const storedPin: StoredPinV2 = {
      algorithm: 'pbkdf2-sha256',
      salt: '0123456789abcdef0123456789abcdef',
      hash: 'c'.repeat(64),
      iterations: 100000,
      version: 2,
    }
    shell.invoke.mockResolvedValueOnce(storedPin)
    const hashed = await hashParentalPin('5678')
    expect(hashed).toEqual(storedPin)
    expect(shell.invoke).toHaveBeenCalledWith('hash_parental_pin', { pin: '5678' })

    const verifyRes: VerifyPinResult = { valid: true, upgradedPin: null }
    shell.invoke.mockResolvedValueOnce(verifyRes)
    const verified = await verifyParentalPin('5678', storedPin)
    expect(verified).toEqual(verifyRes)
    expect(shell.invoke).toHaveBeenCalledWith('verify_parental_pin', { pin: '5678', stored: storedPin })

    shell.inside = false
    expect(await hashParentalPin('5678')).toBeNull()
    expect(await verifyParentalPin('5678', storedPin)).toBeNull()
  })
})

describe('platform and device management boundary', () => {
  it('exposes native status read failures to capability callers when strict reads are requested', async () => {
    const { getPlatformMode, getRemoteServerStatus, getTrustedDevices, getDownloads } = await import('./native')
    shell.inside = true
    for (const read of [getPlatformMode, getRemoteServerStatus, getTrustedDevices, getDownloads]) {
      shell.invoke.mockRejectedValueOnce(new Error('native failure'))
      await expect(read(true)).rejects.toThrow()
    }
  })

  it('distinguishes refused or malformed local folder reads from a checked empty list', async () => {
    const { getLocalLibraries } = await import('./native')
    shell.inside = true
    shell.invoke
      .mockRejectedValueOnce(new Error('private fixture detail'))
      .mockResolvedValueOnce([{ id: 'invalid' }])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('legacy caller fallback'))
    await expect(getLocalLibraries({ requireReceipt: true })).rejects.toThrow('Could not read local media folders.')
    await expect(getLocalLibraries({ requireReceipt: true })).rejects.toThrow('Could not read local media folders.')
    await expect(getLocalLibraries({ requireReceipt: true })).resolves.toEqual([])
    await expect(getLocalLibraries()).resolves.toEqual([])
    expect(shell.invoke.mock.calls).toEqual(Array.from({ length: 4 }, () => ['get_local_libraries']))
  })

  it('uses the dedicated native durable folder receipt for backup and refuses browser substitution', async () => {
    const { getLocalLibraries } = await import('./native')
    shell.inside = true
    shell.invoke.mockRejectedValueOnce(new Error('private fixture')).mockResolvedValueOnce([])
    await expect(getLocalLibraries({ requireDurableReceipt: true })).rejects.toThrow('Could not read local media folders.')
    await expect(getLocalLibraries({ requireDurableReceipt: true })).resolves.toEqual([])
    expect(shell.invoke.mock.calls).toEqual([['get_backup_local_libraries'], ['get_backup_local_libraries']])
    shell.inside = false
    await expect(getLocalLibraries({ requireDurableReceipt: true })).rejects.toThrow('Could not read local media folders.')
  })

  it('uses durable native folder authority for app browsing without changing browser-only checked fallback', async () => {
    const { getLocalLibraries } = await import('./native')
    const folder={id:'owned',name:'Owned local',mediaType:'movies',folders:['/owned/media']}
    shell.inside=true
    shell.invoke.mockRejectedValueOnce(new Error('unreadable native state')).mockResolvedValueOnce([folder,folder]).mockResolvedValueOnce([folder])
    await expect(getLocalLibraries({requireNativeDurableReceipt:true})).rejects.toThrow('Could not read local media folders.')
    await expect(getLocalLibraries({requireNativeDurableReceipt:true})).rejects.toThrow('Could not read local media folders.')
    await expect(getLocalLibraries({requireNativeDurableReceipt:true})).resolves.toEqual([folder])
    expect(shell.invoke.mock.calls).toEqual(Array.from({length:3},()=>['get_backup_local_libraries']))
    shell.inside=false
    vi.stubGlobal('localStorage',{getItem:vi.fn(()=>JSON.stringify([folder]))})
    await expect(getLocalLibraries({requireNativeDurableReceipt:true})).resolves.toEqual([folder])
    expect(shell.invoke.mock.calls).toHaveLength(3)
  })

  it('reads a combined durable DVR configuration without falling back to ordinary getters', async () => {
    const { dvrGetBackupConfiguration } = await import('./native')
    const config = { storagePath:'/authored/dvr',maxStorageBytes:100000,minFreeDiskSpaceBytes:100,defaultPaddingStartMins:2,defaultPaddingEndMins:5,retentionDays:30,autoDeleteUnprotected:true,timeshiftBufferMins:60 }
    const rule = { id:'authored-rule',title:'Authored',channelId:null,recordType:'new_only',paddingStartMins:2,paddingEndMins:5,retentionDays:null,keepMaxEpisodes:null,isActive:true,createdAt:1 }
    shell.inside = true
    shell.invoke.mockRejectedValueOnce(new Error('private fixture')).mockResolvedValueOnce({config:{...config,maxStorageBytes:2**54},rules:[]}).mockResolvedValueOnce({config,rules:[rule,rule]}).mockResolvedValueOnce({config,rules:[rule]})
    await expect(dvrGetBackupConfiguration()).rejects.toThrow('DVR configuration could not be read safely.')
    await expect(dvrGetBackupConfiguration()).rejects.toThrow('DVR configuration could not be read safely.')
    await expect(dvrGetBackupConfiguration()).rejects.toThrow('DVR configuration could not be read safely.')
    await expect(dvrGetBackupConfiguration()).resolves.toEqual({config,rules:[rule]})
    expect(shell.invoke.mock.calls).toEqual(Array.from({length:4},()=>['dvr_get_backup_configuration']))
    shell.inside = false
    await expect(dvrGetBackupConfiguration()).rejects.toThrow('only available in the native app')
  })

  it('distinguishes unreadable transfer lists from confirmed empty lists', async () => {
    const { getDownloads, dvrGetRecordings } = await import('./native')
    shell.inside = true
    shell.invoke
      .mockResolvedValueOnce({ unavailable: true })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
    await expect(getDownloads(true)).rejects.toThrow('Could not read downloads.')
    await expect(dvrGetRecordings()).rejects.toThrow('Kinora could not read recordings.')
    await expect(getDownloads()).resolves.toEqual([])
    await expect(getDownloads(true)).resolves.toEqual([])
    await expect(dvrGetRecordings()).resolves.toEqual([])
    expect(shell.invoke.mock.calls).toEqual([
      ['get_downloads'], ['dvr_get_recordings'], ['get_downloads'], ['get_downloads'], ['dvr_get_recordings'],
    ])
  })

  it('does not simulate server mutations without a native bridge', async () => {
    const { startRemoteServer, stopRemoteServer, setPlatformMode, getPlatformMode } = await import('./native')
    shell.inside = false
    await expect(startRemoteServer()).resolves.toBeNull()
    await expect(stopRemoteServer()).resolves.toBe(false)
    await expect(setPlatformMode('server')).resolves.toBeNull()
    await expect(setPlatformMode('client')).resolves.toBeNull()
    await expect(getPlatformMode()).resolves.toMatchObject({ mode: 'standalone', isServerActive: false })
    await expect(getPlatformMode(true)).rejects.toMatchObject({ code: 'blocked' })
    await expect(setPlatformMode('standalone')).resolves.toBeNull()
    expect(shell.invoke).not.toHaveBeenCalled()
  })

  it('handles platform mode queries and updates', async () => {
    const { getPlatformMode, setPlatformMode } = await import('./native')

    // Web fallback
    shell.inside = false
    const webMode = await getPlatformMode()
    expect(webMode?.mode).toBe('standalone')

    // Inside Tauri
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({
      mode: 'server',
      serverUrl: null,
      isServerActive: true,
      trustedDevicesCount: 2,
      activeConnections: 1,
    })

    const serverMode = await getPlatformMode()
    expect(serverMode?.mode).toBe('server')
    expect(serverMode?.isServerActive).toBe(true)

    shell.invoke.mockResolvedValueOnce({
      mode: 'client',
      serverUrl: 'http://192.168.1.100:5198',
      isServerActive: false,
      trustedDevicesCount: 0,
      activeConnections: 0,
    })

    const clientMode = await setPlatformMode('client', 'http://192.168.1.100:5198')
    expect(clientMode?.mode).toBe('client')
    expect(shell.invoke).toHaveBeenCalledWith('set_platform_mode', {
      mode: 'client',
      serverUrl: 'http://192.168.1.100:5198',
    })
  })

  it('handles trusted devices queries and revocations', async () => {
    const { getTrustedDevices, revokeTrustedDevice, renameTrustedDevice } = await import('./native')

    shell.inside = true
    shell.invoke.mockResolvedValueOnce([
      {
        id: 'dev-1',
        name: 'Living Room TV',
        deviceType: 'tv',
        capabilities: ['remoteControl'],
        authToken: 'tok-1',
        pairedAt: 1700000000,
        lastSeenAt: 1700000050,
        revoked: false,
      },
    ])

    const devs = await getTrustedDevices()
    expect(devs.length).toBe(1)
    expect(devs[0]!.name).toBe('Living Room TV')

    shell.invoke.mockResolvedValueOnce(true)
    const revoked = await revokeTrustedDevice('dev-1')
    expect(revoked).toBe(true)
    expect(shell.invoke).toHaveBeenCalledWith('revoke_trusted_device', { deviceId: 'dev-1' })

    shell.invoke.mockResolvedValueOnce(true)
    const renamed = await renameTrustedDevice('dev-1', 'Bedroom TV')
    expect(renamed).toBe(true)
    expect(shell.invoke).toHaveBeenCalledWith('rename_trusted_device', { deviceId: 'dev-1', newName: 'Bedroom TV' })
  })

  it('does not turn refused or malformed strict remote reads into confirmed empty results', async () => {
    const { getTrustedDevices, getAuditLog } = await import('./native')
    shell.inside = true
    for (const read of [getTrustedDevices, getAuditLog]) {
      shell.invoke.mockRejectedValueOnce(new Error('private storage error'))
      await expect(read(true)).rejects.toThrow(/Could not read/)
      shell.invoke.mockResolvedValueOnce([null])
      await expect(read(true)).rejects.toThrow(/Could not read/)
      shell.invoke.mockResolvedValueOnce([])
      await expect(read(true)).resolves.toEqual([])
      shell.invoke.mockRejectedValueOnce(new Error('private storage error'))
      await expect(read()).resolves.toEqual([])
    }
  })

  it('distinguishes Kinora discovery failure from an empty scan and rejects invalid receiver addresses', async () => {
    const { discoverKinoraServers } = await import('./native')
    shell.inside = true
    const server = { name: 'Fixture', ip: '192.0.2.12', port: 5198, version: '0.7.0', mode: 'server' }
    shell.invoke.mockRejectedValueOnce(new Error('private bridge detail'))
    await expect(discoverKinoraServers(2)).rejects.toThrow(/^Kinora server discovery could not be confirmed\.$/)
    for (const reply of [null, [null], [{ ...server, ip: '192.0.2.12@fixture.invalid' }], [{ ...server, ip: 'cafe' }], [{ ...server, port: 0 }]]) {
      shell.invoke.mockResolvedValueOnce(reply)
      await expect(discoverKinoraServers(2)).rejects.toThrow(/^Kinora server discovery could not be confirmed\.$/)
    }
    shell.invoke.mockResolvedValueOnce([])
    await expect(discoverKinoraServers(2)).resolves.toEqual([])
    const receivers = [server, { ...server, ip: '2001:db8::1' }]
    shell.invoke.mockResolvedValueOnce(receivers)
    await expect(discoverKinoraServers(2)).resolves.toEqual(receivers)
  })

  it('handles audit log and remote channels updates', async () => {
    const { getAuditLog, updateRemoteChannels, updateRemoteSources, updateRemoteLibrary, discoverKinoraServers } = await import('./native')

    shell.inside = true
    shell.invoke.mockResolvedValueOnce([
      {
        id: 'aud-1',
        timestamp: 1700000000,
        deviceId: 'dev-1',
        deviceName: 'Mobile Remote',
        capability: 'RemoteControl',
        action: 'dpad_up',
        details: '{}',
        status: 'success',
      },
    ])

    const audit = await getAuditLog()
    expect(audit.length).toBe(1)
    expect(audit[0]!.action).toBe('dpad_up')

    shell.invoke.mockResolvedValueOnce(true)
    const updated = await updateRemoteChannels([
      { id: 'ch-1', name: 'BBC One', number: 101 },
    ])
    expect(updated).toBe(true)

    shell.invoke.mockResolvedValueOnce(true)
    const updatedSources = await updateRemoteSources([
      { id: 'src-1', label: 'UK Freeview', origin: 'https://example.com/playlist.m3u', channelCount: 40, kind: 'playlist' },
    ])
    expect(updatedSources).toBe(true)

    shell.invoke.mockResolvedValueOnce(true)
    const updatedLib = await updateRemoteLibrary({
      favourites: ['ch-1'],
      watchlist: ['mov-1'],
      watchProgress: [{ itemRef: 'mov-1', title: 'Movie 1', position: 100, duration: 5000, updatedAt: 1700000000 }],
    })
    expect(updatedLib).toBe(true)

    shell.invoke.mockResolvedValueOnce([
      {
        name: 'Kinora Server',
        ip: '192.168.1.50',
        port: 5198,
        version: '0.6.0',
        mode: 'server',
      },
    ])
    const discovered = await discoverKinoraServers(1)
    expect(discovered.length).toBe(1)
    expect(discovered[0]!.ip).toBe('192.168.1.50')
  })
})

describe('updater boundary', () => {
  it('does not report a fabricated update result outside the native shell', async () => {
    shell.inside = false
    await expect(checkForUpdates()).resolves.toBeNull()
  })

  it('invokes check_for_updates over IPC inside the native shell', async () => {
    shell.inside = true
    const mockResult: UpdateCheckResult = {
      status: 'available',
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      releaseDate: '2026-11-15T19:00:00Z',
      releaseNotes: 'Cross-platform release candidate',
      downloadUrl: 'https://example.com/update.tar.gz',
      hasSignature: true,
      platformKey: 'linux-x86_64',
      platformSupported: true,
      error: null,
    }
    shell.invoke.mockResolvedValueOnce(mockResult)
    const res = await checkForUpdates()
    expect(res).toEqual(mockResult)
    expect(shell.invoke).toHaveBeenCalledWith('check_for_updates', {})
  })

  it.each([
    { status: 'madeUp' },
    { currentVersion: '0.7' },
    { latestVersion: '0.8.0+' },
    { hasSignature: 'false' },
    { platformSupported: 'true' },
    { sameVersionRefresh: true },
    { currentBuildCommit: 'not-a-commit' },
  ])('refuses malformed updater IPC fields (%j)', async (override) => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({
      status: 'available', currentVersion: '0.7.0', latestVersion: '0.8.0',
      hasSignature: true, platformSupported: true, ...override,
    })
    expect(await checkForUpdates()).toBeNull()
  })

  it('handles IPC errors gracefully with safe fallback', async () => {
    shell.inside = true
    shell.invoke.mockRejectedValueOnce(new Error('Network unreachable'))
    const res = await checkForUpdates()
    expect(res?.status).toBe('error')
    expect(res?.error).toBe('Network unreachable')
  })

  it('forwards allowPrereleases, force, and extended manifest metadata over IPC', async () => {
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({
      status: 'available',
      currentVersion: '0.6.0',
      latestVersion: '0.7.0-rc.1',
      releaseDate: '2026-12-01T10:00:00Z',
      releaseNotes: 'Release candidate',
      downloadUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0-rc.1/Kinora.AppImage',
      hasSignature: true,
      platformKey: 'linux-x86_64',
      platformSupported: true,
      error: null,
      manifestUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0-rc.1/latest.json',
      assetSizeBytes: 64_000_000,
      releaseUrl: 'https://github.com/millsydotdev/KinoraTV/releases/tag/v0.7.0-rc.1',
      cached: false,
    })

    const res = await checkForUpdates(null, true, true)
    expect(shell.invoke).toHaveBeenCalledWith('check_for_updates', {
      allowPrereleases: true,
      force: true,
    })
    expect(res?.manifestUrl).toContain('v0.7.0-rc.1/latest.json')
    expect(res?.assetSizeBytes).toBe(64_000_000)
    expect(res?.releaseUrl).toContain('/releases/tag/v0.7.0-rc.1')
    expect(res?.cached).toBe(false)
  })

  it('invokes install_discovered_update and restart_app inside the native shell', async () => {
    const { installUpdate, restartApp } = await import('./native')
    shell.inside = true
    shell.invoke.mockResolvedValueOnce({
      success: true,
      restartRequired: true,
      installedVersion: '0.6.5',
      installedBuildCommit: 'abcdef12',
      error: null,
    })
    const outcome = await installUpdate(
      undefined,
      'https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.5/latest.json',
      '0.6.5', 'abcdef12', false,
    )
    expect(shell.invoke).toHaveBeenCalledWith('install_discovered_update', {
      manifestUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.5/latest.json',
      expectedVersion: '0.6.5', expectedCommit: 'abcdef12', allowPrereleases: false,
    })
    expect(outcome).toEqual({
      success: true,
      restartRequired: true,
      installedVersion: '0.6.5',
      installedBuildCommit: 'abcdef12',
      error: undefined,
    })

    shell.invoke.mockResolvedValueOnce(undefined)
    await restartApp()
    expect(shell.invoke).toHaveBeenCalledWith('restart_app')
  })
})

it('rejects malformed series evaluation receipts instead of acknowledging an empty batch', async () => {
  const { dvrEvaluateSeriesRules } = await import('./native')
  shell.inside = true
  for (const raw of [null, {}, [null], [{}], [{ id: 'partial', channelId: 'channel', title: 'Title', status: 'scheduled', startTime: 1, endTime: 2 }]]) {
    shell.invoke.mockResolvedValueOnce(raw)
    await expect(dvrEvaluateSeriesRules([], 1)).rejects.toThrow()
  }
  const receipt = { recordings: [], noMatch: [], existingPartial: [], rejected: [], retryable: [], retentionPending: false, retentionChanged: false }
  shell.invoke.mockResolvedValueOnce(receipt)
  await expect(dvrEvaluateSeriesRules([], 1)).resolves.toEqual(receipt)
  expect(shell.invoke).toHaveBeenLastCalledWith('dvr_evaluate_series_rules', { programmes: [], ticket: 1 })
})

it('accepts only a native-issued safe series ticket', async () => {
  const { beginSeriesEvaluation } = await import('./native')
  shell.inside = true
  for (const raw of [undefined, {}, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    shell.invoke.mockResolvedValueOnce(raw)
    await expect(beginSeriesEvaluation()).rejects.toThrow()
  }
  shell.invoke.mockResolvedValueOnce(null)
  await expect(beginSeriesEvaluation()).resolves.toBeNull()
  shell.invoke.mockResolvedValueOnce(42)
  await expect(beginSeriesEvaluation()).resolves.toBe(42)
})

it('rejects ambiguous or out-of-range series outcome indices', async () => {
  const { dvrEvaluateSeriesRules } = await import('./native')
  shell.inside = true
  const row = { channelId: 'channel', channelName: 'Channel', programmeId: 'programme',
    title: 'Show', startTime: 1, endTime: 2 }
  for (const outcome of [
    { rejected: [{ index: 0, reason: 'owner_mismatch' }], retryable: [0] },
    { rejected: [], retryable: [1] },
    { rejected: [{ index: 0, reason: 'unknown' }], retryable: [] },
  ]) {
    shell.invoke.mockResolvedValueOnce({ recordings: [], noMatch: [], existingPartial: [], retentionPending: false, retentionChanged: false, ...outcome })
    await expect(dvrEvaluateSeriesRules([row], 1)).rejects.toThrow()
  }
})

it('binds scheduled receipts to the exact programme and rejects incomplete outcomes', async () => {
  const { dvrEvaluateSeriesRules } = await import('./native')
  shell.inside = true
  const candidate = { channelId: 'channel', channelName: 'Channel', programmeId: 'programme', title: 'Show', startTime: 1, endTime: 2 }
  const recording = { id: 'rec', channelId: 'channel', channelName: 'Channel', programmeId: 'programme',
    title: 'Show', startTime: 1, endTime: 2, durationSecs: 1, paddingStartMins: 0, paddingEndMins: 0,
    createdAt: 1, fileSizeBytes: 0, channelLogo: null, description: null, errorMessage: null,
    filePath: null, seriesRuleId: 'rule', isProtected: false, status: 'scheduled' }
  const receipt = { recordings: [{ index: 0, recording }], noMatch: [], existingPartial: [], rejected: [], retryable: [],
    retentionPending: false, retentionChanged: false }
  shell.invoke.mockResolvedValueOnce(receipt)
  await expect(dvrEvaluateSeriesRules([candidate], 1)).resolves.toEqual(receipt)
  for (const invalid of [
    { ...receipt, recordings: [{ index: 0, recording: { ...recording, channelId: 'other' } }] },
    { ...receipt, recordings: [{ index: 0, recording: { ...recording, programmeId: 'other' } }] },
    { ...receipt, noMatch: [0] }, { ...receipt, recordings: [] },
    { ...receipt, recordings: [], rejected: [{ index: 0, reason: { toString: () => 'owner_mismatch' } }] },
  ]) {
    shell.invoke.mockResolvedValueOnce(invalid)
    await expect(dvrEvaluateSeriesRules([candidate], 1)).rejects.toThrow()
  }
})

it('requires a native acknowledgement for conditional source saves', async () => {
  const saved = { sources: [], guides: [], mappings: [] }
  shell.inside = true
  for (const response of [undefined, false, {}, 'removed']) {
    shell.invoke.mockResolvedValueOnce(response)
    await expect(saveSources(saved, undefined, true, saved)).rejects.toMatchObject({ code: 'storage' })
  }
  shell.invoke.mockResolvedValueOnce(null)
  await expect(saveSources(saved, undefined, true, saved)).resolves.toBeUndefined()
  expect(shell.invoke).toHaveBeenLastCalledWith('save_sources', { saved, checked: true, expected: saved })
  shell.inside = false
  await expect(saveSources(saved, undefined, true, saved)).rejects.toMatchObject({ code: 'storage' })
})

it('preserves structured subtitle provider failures for visible retry feedback', async () => {
  const { fetchSubtitle, downloadOpensubtitlesFile } = await import('./native')
  shell.inside = true
  const failure = { code: 'http-status', message: 'OpenSubtitles subtitle download quota or rate limit reached (HTTP 429).' }
  shell.invoke.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockRejectedValueOnce({ unexpected: 'private data' })
  await expect(fetchSubtitle('https://api.opensubtitles.com/api/v1/subtitles')).rejects.toMatchObject(failure)
  await expect(downloadOpensubtitlesFile(42, 'fixture-key')).rejects.toMatchObject(failure)
  await expect(downloadOpensubtitlesFile(42)).rejects.toThrow('Could not download subtitles. Retry the download.')
})
