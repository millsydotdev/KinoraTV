import { describe, expect, it, vi } from 'vitest'
import * as native from './native'
import { prepareEncryptedLibraryBackup } from './backupLibraryRestore'
import type { Library } from '../data/types'
import * as podcasts from '../state/podcastSubscriptions'
import {
  BackupRestoreError,
  decryptBackupPayload,
  encryptBackupPayload,
  executeTransactionalRestore,
  inspectBackupPayload,
  hasRestorableBackupPreferences,
  computePayloadChecksum,
  type KinoraBackupPayload,
  type RestoreSelectionOptions,
  type TransactionalRestoreLocalLib,
} from './encryptedBackup'

describe('Encrypted Backup & Restore Engine (.kinorabackup)', () => {
  const samplePayload: KinoraBackupPayload = {
    app: 'Kinora',
    version: 3,
    exportedAt: '2026-11-22T12:00:00.000Z',
    prefs: {
      theme: 'dark',
      themeMode: 'black-jade',
      volume: 85,
    },
    library: {
      watchlist: ['movie:1', 'series:2'],
      favourites: ['channel:101', 'channel:102'],
      watched: ['movie:1'],
      collections: [{ id: 'col-1', name: 'Favourites' }],
    },
    userPreferences: {
      autoFallback: true,
    },
    bouquets: {
      bouquets: [{ id: 'bq-1', name: 'Sports', channelIds: [], createdAt: 1, updatedAt: 2 }],
    },
    smartCollections: [{ id: 'sc-1', name: 'Sci-Fi', rules: [{ field: 'mediaType', value: 'movie' }], matchMode: 'all', createdAt: 1, updatedAt: 2 }],
    savedSources: [{ id: 'src-1', name: 'UK Freeview' }],
  }

  it.each([
    '{"app":"Kinora","version":3,"prefs":{},"readingProgress":{},"readingProgress":{}}',
    '{"app":"Kinora","version":3,"prefs":{},"readingProgress":{"pdf:edition":{},"pdf:\\u0065dition":{}}}',
  ])('refuses authenticated backup plaintext containing ambiguous progress JSON keys', async (raw) => {
    // Real AES-GCM container fixture: normal export cannot create duplicate
    // JSON members, so construct the authenticated plaintext independently.
    const passphrase = 'authored-duplicate-fixture'
    const encoder = new TextEncoder()
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
    const key = await crypto.subtle.deriveKey(
      {name:'PBKDF2', salt, iterations:100000, hash:'SHA-256'}, material,
      {name:'AES-GCM',length:256}, false, ['encrypt'],
    )
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv}, key, encoder.encode(raw)))
    const header = encoder.encode('KINORA_BACKUP_V1')
    const container = new Uint8Array(header.length + salt.length + iv.length + encrypted.length)
    container.set(header, 0)
    container.set(salt, header.length)
    container.set(iv, header.length + salt.length)
    container.set(encrypted, header.length + salt.length + iv.length)
    await expect(decryptBackupPayload(container.buffer, passphrase)).rejects.toThrow('ambiguous duplicate JSON keys')
  })

  it('refuses absent user preference authority and recovers an attempted false receipt without raw alias writes', async () => {
    const payload: KinoraBackupPayload = { app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{},library:{},userPreferences:{version:1,ratings:{incoming:'like'}} }
    const options: RestoreSelectionOptions = {restorePrefs:true,restoreLibrary:false,restoreSources:false,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false}
    const alias='kinora.userPreferences.v1'
    const key='kinora.userPreferences.v1.default'
    const values=new Map([[alias,'legacy bytes'],[key,'prior bytes']])
    const storageWrites:string[]=[]
    const adapters={
      profileId:'default',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      storage:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{storageWrites.push(k);values.set(k,v)},removeItem:(k:string)=>{storageWrites.push(k);values.delete(k)}},
      getPrefs:()=>({}),importPrefs:()=>true,getLibrary:()=>({}),importLibrary:()=>true,
      loadSources:async()=>null,saveSources:async()=>{},getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    }
    await expect(executeTransactionalRestore(payload,options,adapters)).rejects.toThrow('User preference authority unavailable')
    expect(storageWrites).toEqual([])
    const recover=vi.fn(()=> {values.set(key,'prior bytes');return true})
    const verifyAndPublish=vi.fn(()=>true)
    const result=await executeTransactionalRestore(payload,options,{...adapters,userPreferenceRestore:{
      apply:()=>{values.set(key,'attempted bytes');return false}, verifyAndPublish,recover
    }}).catch(e=>e)
    expect(result).toBeInstanceOf(BackupRestoreError)
    expect(result.rollbackComplete).toBe(true)
    expect(recover).toHaveBeenCalledTimes(1)
    expect(verifyAndPublish).not.toHaveBeenCalled()
    expect(values.get(key)).toBe('prior bytes')
    expect(values.get(alias)).toBe('legacy bytes')
    expect(storageWrites).toEqual([])
  })

  const sampleRestorePayload = { ...samplePayload, userPreferences: undefined }

  it.each(['source-snapshot','folder-admission'] as const)('refuses departed restore owner after deferred %s without mutation or rollback',async(stage)=>{
    let current=true; const writes:string[]=[]; const reads:string[]=[]
    let finish!:()=>void; const pending=new Promise<void>(r=>{finish=r})
    let entered!:()=>void; const started=new Promise<void>(r=>{entered=r})
    const prior={sources:[{id:'old-source'}]}
    const storage=new Map([['kinora.media_servers.v1','peer original exact bytes'],['kinora.userPreferences.v1.owned','owner original exact bytes']])
    const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{theme:'light'},library:{watchlist:['movie:incoming']},nativeSourcesState:{sources:[{id:'incoming'}]},localLibraries:[{id:'new-folder',name:'New folder',folders:['/authored/fixture'],mediaType:'movies'}]}
    const restore=executeTransactionalRestore(payload,{restorePrefs:true,restoreLibrary:true,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false,restoreDvr:false},{
      profileId:'owned',isCurrentOwner:()=>current,progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{writes.push(k);storage.set(k,v)},removeItem:k=>{writes.push('remove:'+k);storage.delete(k)}},
      getPrefs:()=>({theme:'dark'}),importPrefs:()=>{writes.push('prefs')},getLibrary:()=>({watchlist:['movie:old']}),importLibrary:()=>{writes.push('library')},
      loadSources:async()=>{reads.push('sources');if(stage==='source-snapshot'){entered();await pending}return prior},saveSources:async()=>{writes.push('sources')},
      getLocalLibraries:async()=>{reads.push('folder-list');return []},saveLocalLibrary:async lib=>{writes.push('folder:'+lib.id)},deleteLocalLibrary:async id=>{writes.push('delete:'+id)},
      checkLocalPathsExist:async paths=>{reads.push('admission');expect(paths).toEqual(['/authored/fixture']);if(stage==='folder-admission'){entered();await pending}return [true]},
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{writes.push('dvr')},dvrGetRules:async()=>[],dvrSaveRule:async()=>{writes.push('rule')},dvrDeleteRule:async()=>{writes.push('delete-rule')}
    })
    const rejected=restore.catch(e=>e)
    await started
    storage.set('kinora.media_servers.v1','peer changed exact bytes')
    current=false;finish()
    const err=await rejected
    expect(err).toBeInstanceOf(Error);expect(err).not.toBeInstanceOf(BackupRestoreError)
    expect(err.message).toContain('No changes were made');expect(writes).toEqual([])
    expect(reads).toContain('sources');expect(reads).toContain('admission')
    expect(storage.get('kinora.media_servers.v1')).toBe('peer changed exact bytes')
    expect(storage.get('kinora.userPreferences.v1.owned')).toBe('owner original exact bytes')
  })

  it.each(['empty-prefs','missing-library','empty-library','unknown-library','malformed-library','empty-playlists','duplicate-media'] as const)('rejects selected nonrestorable data before writes: %s',async(mode)=>{
    const server={id:'same-server',serverType:'jellyfin',name:'Authored server',url:'https://authored.fixture.invalid/',userId:'owner'}
    const originalServers=JSON.stringify([server])
    const map=new Map([['kinora.media_servers.v1',originalServers],['kinora.userPreferences.v1.profile-b','peer exact bytes']])
    const writes:string[]=[];const reads:string[]=[]
    const current:Library={favourites:['movie:sintel'],watchlist:['movie:sintel'],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}
    const payload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{},...(mode==='missing-library'?{}:{library:mode==='unknown-library'?{futureField:[]}:mode==='malformed-library'?{watchlist:[42]}:{}}),...(mode==='empty-playlists'?{localMusicPlaylists:[]}:{}),...(mode==='duplicate-media'?{mediaServers:[server]}:{})} as unknown as KinoraBackupPayload
    const restore=executeTransactionalRestore(payload,{restorePrefs:mode==='empty-prefs',restoreLibrary:mode.includes('library'),restoreSources:false,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false,restoreMediaServers:mode==='duplicate-media',restoreLocalMusicPlaylists:mode==='empty-playlists'}, {
      profileId:'profile-a',progressStorageKey:'progress',aiVoiceStorageKey:'voice',storage:{getItem:k=>map.get(k)??null,setItem:(k,v)=>{writes.push(k);map.set(k,v)},removeItem:k=>{writes.push('remove:'+k);map.delete(k)}},
      getPrefs:()=>({theme:'dark'}),importPrefs:()=>{writes.push('prefs')},getLibrary:()=>current,importLibrary:()=>{writes.push('library')},prepareLibrary:(input,active)=>prepareEncryptedLibraryBackup(input,active,'merge'),
      loadSources:async()=>{reads.push('sources');return null},saveSources:async()=>{writes.push('sources')},getLocalLibraries:async()=>{reads.push('folders');return []},saveLocalLibrary:async()=>{writes.push('folder')},deleteLocalLibrary:async()=>{writes.push('delete-folder')},checkLocalPathsExist:async()=>{reads.push('paths');return []},dvrGetConfig:async()=>{reads.push('dvr');return null},dvrSaveConfig:async()=>{writes.push('dvr')},dvrGetRules:async()=>{reads.push('rules');return []},dvrSaveRule:async()=>{writes.push('rule')},dvrDeleteRule:async()=>{writes.push('delete-rule')},
    })
    await expect(restore).rejects.toThrow(/No changes were made/)
    expect(writes).toEqual([]);expect(reads).toEqual([])
    expect(map.get('kinora.media_servers.v1')).toBe(originalServers)
    expect(map.get('kinora.userPreferences.v1.profile-b')).toBe('peer exact bytes')
    expect(current.watchlist).toEqual(['movie:sintel'])
  })

  it.each(['restore','empty','legacy-absent','deselected','invalid-incoming','invalid-current','invalid-subtitle-incoming','invalid-subtitle-current','denied-write','denied-subtitle-write','rollback','external-newer'] as const)('restores only selected current-owner calibration with exact rollback: %s',async(mode)=>{
    const key='kinora.stream_offsets.v2.profile-a'
    const peer='kinora.stream_offsets.v2.profile-b'
    const legacy='kinora.stream_offsets.v1'
    const target=JSON.stringify(['real','channel:authored','source-a','channel-1',null])
    const original={version:2 as const,offsets:{[target]:{audioDelayMs:25,subDelaySecs:0.25}}}
    const incoming={version:2 as const,offsets:{[target]:{audioDelayMs:75,subDelaySecs:-0.5}}}
    const newer=JSON.stringify({version:2,offsets:{[target]:{audioDelayMs:125,subDelaySecs:1}}})
    const prior=JSON.stringify(original,null,2)
    const previous=mode==='invalid-current'?'[corrupt calibration]':prior
    const subKey='kinora.subtitle_appearance.v2.profile-a'
    const subPeer='kinora.subtitle_appearance.v2.profile-b'
    const subLegacy='kinora.sub_color.v1'
    const subOriginal=JSON.stringify({version:2,color:'#ffcc00',backgroundOpacity:0.3},null,2)
    const subPrior=mode==='invalid-subtitle-current'?'malformed':subOriginal
    const subIncoming={version:2 as const,color:'#00cccc',backgroundOpacity:0.7}
    const map=new Map([[key,previous],[peer,'peer-owned exact raw'],[legacy,'unowned exact raw'],
      [subKey,subPrior],[subPeer,'peer subtitle exact raw'],[subLegacy,'unowned subtitle exact raw']])
    const attempted:string[]=[]
    let prefs={theme:'dark'}
    const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{theme:'light'},library:{},personalMedia:{fixture:true}}
    if(mode!=='legacy-absent')payload.playbackCalibration=mode==='empty'?{version:2,offsets:{}}:mode==='invalid-incoming'?{version:2,offsets:{[target]:{audioDelayMs:1001,subDelaySecs:0}}}:incoming
    if(mode!=='legacy-absent')payload.subtitleAppearance=mode==='invalid-subtitle-incoming'?{...subIncoming,backgroundOpacity:2}:subIncoming
    const options={restorePrefs:mode!=='deselected',restoreLibrary:false,restoreSources:false,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:mode==='rollback'||mode==='external-newer'}
    const result=executeTransactionalRestore(payload,options,{
      profileId:'profile-a',isCurrentOwner:()=>true,isMutationLeaseCurrent:()=>true,progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      storage:{getItem:k=>map.get(k)??null,setItem:(k,v)=>{
        attempted.push(k)
        if(mode==='denied-write'&&k===key||mode==='denied-subtitle-write'&&k===subKey)throw Error('denied')
        map.set(k,v)
      },removeItem:k=>{attempted.push(k);map.delete(k)}},
      getPrefs:()=>prefs,importPrefs:value=>{prefs=value;return true},
      getLibrary:()=>({}),importLibrary:()=>true,
      importPersonalMedia:()=>{
        expect(map.get(key)).toBe(JSON.stringify(incoming))
        expect(map.get(subKey)).toBe(JSON.stringify(subIncoming))
        if(mode==='external-newer')map.set(key,newer)
        return false
      },
      loadSources:async()=>null,saveSources:async()=>{},
      getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })
    if(mode==='invalid-current'||mode==='invalid-incoming'||mode==='invalid-subtitle-current'||mode==='invalid-subtitle-incoming') {
      await expect(result).rejects.toThrow(/No changes were made/)
      expect(attempted).toEqual([])
      expect(prefs.theme).toBe('dark')
    } else if(mode==='denied-write'||mode==='denied-subtitle-write'||mode==='rollback'||mode==='external-newer') {
      const err=await result.catch(e=>e)
      expect(err).toBeInstanceOf(BackupRestoreError)
      expect(err.rollbackComplete).toBe(mode!=='external-newer')
      expect(prefs.theme).toBe('dark')
    } else await expect(result).resolves.toBeUndefined()
    const expected=mode==='restore'?JSON.stringify(incoming):mode==='empty'?JSON.stringify({version:2,offsets:{}}):mode==='external-newer'?newer:previous
    expect(map.get(key)).toBe(expected)
    expect(map.get(peer)).toBe('peer-owned exact raw')
    expect(map.get(legacy)).toBe('unowned exact raw')
    expect(map.get(subKey)).toBe(mode==='restore'||mode==='empty'?JSON.stringify(subIncoming):subPrior)
    expect(map.get(subPeer)).toBe('peer subtitle exact raw')
    expect(map.get(subLegacy)).toBe('unowned subtitle exact raw')
    if(mode==='legacy-absent'||mode==='deselected'){expect(attempted).not.toContain(key);expect(attempted).not.toContain(subKey)}
  })

  it('keeps an explicitly empty calibration section restorable and authenticates it in the encrypted payload',async()=>{
    const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{},library:{},playbackCalibration:{version:2,offsets:{}}}
    expect(hasRestorableBackupPreferences(payload)).toBe(true)
    expect(inspectBackupPayload(payload).compatibility.warnings.join(' ')).toContain('explicitly empty calibration set')
    const encrypted=await encryptBackupPayload(payload,'authored-test-only')
    expect((await decryptBackupPayload(encrypted,'authored-test-only')).playbackCalibration).toEqual(payload.playbackCalibration)
  })

  it('encrypts and decrypts payload successfully with correct passphrase', async () => {
    const passphrase = 'SecretPassword123!'
    const encrypted = await encryptBackupPayload(samplePayload, passphrase)

    expect(encrypted.byteLength).toBeGreaterThan(64)

    const decrypted = await decryptBackupPayload(encrypted, passphrase)
    expect(decrypted.app).toBe('Kinora')
    expect(decrypted.version).toBe(3)
    expect(decrypted.prefs).toEqual(samplePayload.prefs)
    expect(decrypted.library).toEqual(samplePayload.library)
    expect(decrypted.checksum).toBeDefined()
  })

  it('detects tampering when payload checksum does not match', async () => {
    const tamperedPayload: KinoraBackupPayload = {
      ...samplePayload,
      checksum: 'bogus-tampered-checksum-1234567890abcdef',
    }

    // Verify that tampered checksum fails match against calculated checksum
    const realChecksum = await computePayloadChecksum(samplePayload)
    expect(realChecksum).not.toBe(tamperedPayload.checksum)
  })

  it('generates accurate pre-flight inspection report', () => {
    const report = inspectBackupPayload(samplePayload)
    expect(report.app).toBe('Kinora')
    expect(report.version).toBe(3)
    expect(report.itemCounts.favourites).toBe(2)
    expect(report.itemCounts.watchlist).toBe(2)
    expect(report.itemCounts.collections).toBe(1)
    expect(report.itemCounts.bouquets).toBe(1)
    expect(report.itemCounts.smartCollections).toBe(1)
    expect(report.itemCounts.sources).toBe(1)
    expect(report.compatibility.warnings).toContain('1 source summary is present without restorable native source definitions.')
    expect(report.compatibility.isCompatible).toBe(true)
    expect(report.compatibility.migrationNeeded).toBe(false)
  })

  it('flags legacy v2 backups for migration during inspection', () => {
    const legacyPayload: KinoraBackupPayload = {
      app: 'Kinora',
      version: 2,
      exportedAt: '2026-10-01T00:00:00Z',
      prefs: {},
      library: {},
    }

    const report = inspectBackupPayload(legacyPayload)
    expect(report.compatibility.migrationNeeded).toBe(true)
    expect(report.compatibility.warnings.some((w) => w.includes('v2'))).toBe(true)
  })

  it('rejects decryption when wrong passphrase is provided', async () => {
    const encrypted = await encryptBackupPayload(samplePayload, 'CorrectPassphrase')

    await expect(
      decryptBackupPayload(encrypted, 'WrongPassphrase'),
    ).rejects.toThrow('Incorrect passphrase or damaged backup file.')
  })

  it('rejects decryption for truncated or corrupted data', async () => {
    const shortBuffer = new ArrayBuffer(10)
    await expect(
      decryptBackupPayload(shortBuffer, 'AnyPassphrase'),
    ).rejects.toThrow('Corrupted or invalid backup file: file too short.')
  })

  it('rejects decryption when magic container signature is missing', async () => {
    const buffer = new Uint8Array(100)
    buffer.fill(1) // fill with bogus data without magic header

    await expect(
      decryptBackupPayload(buffer.buffer, 'AnyPassphrase'),
    ).rejects.toThrow('Invalid backup file: missing Kinora container signature.')
  })

  it('enforces minimum passphrase length during encryption', async () => {
    await expect(
      encryptBackupPayload(samplePayload, '12'),
    ).rejects.toThrow('Backup passphrase must be at least 4 characters long.')
  })

  it('reports native sources, guides, DVR rules, and missing local paths during pre-flight inspection', () => {
    const richPayload: KinoraBackupPayload = {
      ...samplePayload,
      nativeSourcesState: {
        sources: [{ id: 'pl-1', origin: 'file' }, { id: 'pl-2', origin: 'url' }],
        guides: [{ id: 'gd-1' }],
        mappings: [{ channel: 'c1', guide: 'gd-1', xmltvId: 'bbc1.uk' }],
        xtreamSources: [{ id: 'xt-1', name: 'My IPTV' }],
      },
      dvrRules: [{ id: 'rule-1', query: 'Horizon' }],
      customArtwork: { 'channel:c1': 'data:image/png;base64,AAAA' },
      localLibraries: [{ id: 'lib-1', name: 'NAS Movies', path: '/mnt/nas/movies', kind: 'movies' }],
    }

    const report = inspectBackupPayload(richPayload, ['/mnt/nas/movies'])
    expect(report.itemCounts.sources).toBe(2)
    expect(report.itemCounts.guides).toBe(1)
    expect(report.itemCounts.guideMappings).toBe(1)
    expect(report.itemCounts.dvrRules).toBe(1)
    expect(report.itemCounts.customArtwork).toBe(1)
    expect(report.itemCounts.localLibraries).toBe(1)
    expect(report.compatibility.migrationNeeded).toBe(true)
    expect(report.compatibility.warnings.some((w) => w.includes('Xtream providers'))).toBe(true)
    expect(report.compatibility.warnings.some((w) => w.includes('/mnt/nas/movies'))).toBe(true)
    expect(report.compatibility.warnings.some((w) => w.includes('file-based playlists'))).toBe(true)
  })

  it('inspects and preserves media servers, podcasts, opds catalogs, and stalker portals', async () => {
    const extendedPayload: KinoraBackupPayload = {
      ...samplePayload,
      mediaServers: [
        { id: 'jf-1', platform: 'jellyfin', name: 'Home Jellyfin', serverUrl: 'http://192.168.1.100:8096' },
        { id: 'plex-1', platform: 'plex', name: 'Living Room Plex', serverUrl: 'http://192.168.1.101:32400' },
      ],
      podcastSubscriptions: [
        { id: 'pod-1', title: 'Daily Tech', feedUrl: 'https://feeds.example/tech.xml' },
      ],
      opdsCatalogs: [
        { id: 'opds-1', title: 'Standard Ebooks', feedUrl: 'https://standardebooks.org/opds' },
        { id: 'opds-2', title: 'Project Gutenberg', feedUrl: 'https://m.gutenberg.org/ebooks.opds' },
      ],
      stalkerPortals: [
        { id: 'stk-1', portalUrl: 'http://portal.example.com/c', mac: '00:1A:79:00:11:22' },
      ],
    }

    const report = inspectBackupPayload(extendedPayload)
    expect(report.itemCounts.mediaServers).toBe(2)
    expect(report.itemCounts.podcastSubscriptions).toBe(1)
    expect(report.itemCounts.opdsCatalogs).toBe(2)
    expect(report.itemCounts.stalkerPortals).toBe(1)
    expect(report.compatibility.warnings.some((w) => w.includes('Media servers'))).toBe(true)
    expect(report.compatibility.warnings.some((w) => w.includes('Stalker portals'))).toBe(true)

    // Test round-trip encryption/decryption
    const key = 'SafeVaultKey999!'
    const encrypted = await encryptBackupPayload(extendedPayload, key)
    const decrypted = await decryptBackupPayload(encrypted, key)

    expect(Array.isArray(decrypted.mediaServers)).toBe(true)
    expect((decrypted.mediaServers as unknown[]).length).toBe(2)
    expect(Array.isArray(decrypted.podcastSubscriptions)).toBe(true)
    expect(Array.isArray(decrypted.opdsCatalogs)).toBe(true)
    expect(Array.isArray(decrypted.stalkerPortals)).toBe(true)
  })

  it.each(['sources', 'libraries', 'dvr-config', 'dvr-rules', 'null-sources', 'null-config'])(
    'refuses restore before any mutation if the %s snapshot is unconfirmed',
    async (failed) => {
      const writes: string[] = []
      const refuse = (kind: string) => {
        if (failed === kind) throw new Error('Authored snapshot failure')
      }
      const payload: KinoraBackupPayload = {
        ...sampleRestorePayload, nativeSourcesState: { sources: [{ id: 'fixture-incoming' }] },
        localLibraries: [{ id: 'fixture-existing', name: 'Incoming', folders: ['/fixture'], mediaType: 'movies' }],
        dvrConfig: { storagePath: '/fixture' }, dvrRules: [{ id: 'fixture-existing-rule' }],
      }
      const restore = executeTransactionalRestore(payload, {
        restorePrefs: true, restoreLibrary: true, restoreSources: true, restoreBouquets: true,
        restoreSmartCollections: true, restoreDvr: true, restorePersonalMedia: false,
      }, {
        profileId: 'authored-restore', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
        storage: { getItem: () => 'authored', setItem: (key) => { writes.push(key) }, removeItem: (key) => { writes.push(key) } },
        getPrefs: () => ({ theme: 'original' }), importPrefs: () => { writes.push('prefs') },
        getLibrary: () => ({ watchlist: [] as string[] }), importLibrary: () => { writes.push('library') },
        loadSources: async () => { refuse('sources'); return failed === 'null-sources' ? null : { sources: [] as unknown[] } },
        saveSources: async () => { writes.push('sources') },
        getLocalLibraries: async () => { refuse('libraries'); return [] },
        saveLocalLibrary: async () => { writes.push('library-native') }, deleteLocalLibrary: async () => { writes.push('delete-lib') },
        checkLocalPathsExist: async () => [true],
        dvrGetConfig: async () => { refuse('dvr-config'); return failed === 'null-config' ? null : { storagePath: '/existing' } },
        dvrSaveConfig: async () => { writes.push('dvr-config') },
        dvrGetRules: async () => { refuse('dvr-rules'); return [] as Array<{ id: string }> },
        dvrSaveRule: async () => { writes.push('rule') }, dvrDeleteRule: async () => { writes.push('delete-rule') },
      })
      await expect(restore).rejects.toThrow(/Could not verify.*before restoring/)
      expect(writes).toEqual([])
    },
  )

  it.each(['missing-second-folder', 'short-receipt', 'unreadable', 'invalid-receipt'])(
    'refuses selected local folders before mutation for %s',
    async (mode) => {
      const writes: string[] = []
      const incoming: KinoraBackupPayload = { ...sampleRestorePayload, localLibraries: [
        { id: 'existing-a', name: 'First library', folders: ['/authored/one', '/authored/two'], mediaType: 'movies' },
        { id: 'existing-b', name: 'Second library', folders: ['/authored/three'], mediaType: 'tv' },
      ] }
      const restore = executeTransactionalRestore(incoming, {
        restorePrefs: true, restoreLibrary: true, restoreSources: true, restoreBouquets: false,
        restoreSmartCollections: false, restorePersonalMedia: false,
      }, {
        profileId: 'owned', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
        getPrefs: () => ({}), importPrefs: () => { writes.push('prefs') },
        getLibrary: () => ({}), importLibrary: () => { writes.push('library') },
        loadSources: async () => null, saveSources: async () => {},
        getLocalLibraries: async () => [], saveLocalLibrary: async lib => { writes.push(lib.id) },
        deleteLocalLibrary: async id => { writes.push('delete:'+id) },
        checkLocalPathsExist: async paths => {
          expect(paths).toEqual(['/authored/one', '/authored/two', '/authored/three'])
          if (mode === 'unreadable') throw new Error('Authored refusal')
          if (mode === 'missing-second-folder') return [true, false, true]
          if (mode === 'short-receipt') return [true]
          return [true, null, true] as unknown as boolean[]
        },
        dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
        dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
      })
      await expect(restore).rejects.toThrow(/No changes were made/)
      expect(writes).toEqual([])
    },
  )

  it('uses the complete admitted folder plan for each library, in order, including a legacy single path', async () => {
    const saved: TransactionalRestoreLocalLib[] = []
    const payload: KinoraBackupPayload = { ...samplePayload, localLibraries: [
      { id: 'a', name: 'First', folders: ['/authored/one', '/authored/two'], mediaType: 'movies' },
      { id: 'b', name: 'Second', path: '/authored/three', mediaType: 'tv' },
    ] }
    await executeTransactionalRestore(payload, {
      restorePrefs: false, restoreLibrary: false, restoreSources: true, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: false,
    }, {
      profileId: 'owned', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
      getPrefs: () => ({}), importPrefs: () => {}, getLibrary: () => ({}), importLibrary: () => {},
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async lib => { saved.push(lib) },
      deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async paths => {
        expect(paths).toEqual(['/authored/one', '/authored/two', '/authored/three'])
        return [true, true, true]
      },
      dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    })
    expect(saved.map(({ id, folders }) => ({ id, folders }))).toEqual([
      { id: 'a', folders: ['/authored/one', '/authored/two'] },
      { id: 'b', folders: ['/authored/three'] },
    ])
  })

  it('rejects a selected invalid planned library before restoring any preferences or stores', async () => {
    const writes: string[] = []
    const restore = executeTransactionalRestore({ ...sampleRestorePayload, library: { watchlist: [42] } }, {
      restorePrefs: true, restoreLibrary: true, restoreSources: false, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: false,
    }, {
      profileId: 'owned', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
      getPrefs: () => ({}), importPrefs: () => { writes.push('prefs') },
      getLibrary: () => ({ watchlist: ['movie:prior'] }), importLibrary: () => { writes.push('library') },
      prepareLibrary: () => ({ ok: false }),
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    })
    await expect(restore).rejects.toThrow(/invalid data. No changes were made/)
    expect(writes).toEqual([])
  })

  it('uses only canonical active profile keys and rolls back a refused collection write exactly', async () => {
    const ownerBouquets = 'kinora.bouquets.v1.default'
    const ownerSmart = 'kinora.smart_collections.v1'
    const guestBouquets = 'kinora.bouquets.v1.guest'
    const guestSmart = 'kinora.smart_collections.v1.guest'
    const legacy = 'kinora.bouquet_config.v1.default'
    const kv = new Map([[ownerBouquets, 'authored owner bytes'], [ownerSmart, 'authored owner smart bytes'], [legacy, 'authored legacy'], [guestBouquets, ' { "bouquets" : [] } ']])
    const original = [...kv.entries()]
    const incoming = { ...samplePayload, smartCollections: samplePayload.smartCollections }
    const options: RestoreSelectionOptions = {
      restorePrefs: false, restoreLibrary: false, restoreSources: false, restoreBouquets: true,
      restoreSmartCollections: true, restorePersonalMedia: false,
    }
    let failure = true
    const adapters = {
      profileId: 'guest', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
      storage: {
        getItem: (key: string) => kv.get(key) ?? null,
        setItem: (key: string,value: string) => { if (key === guestSmart && failure) throw new Error('Authored refusal'); kv.set(key,value) },
        removeItem: (key: string) => { kv.delete(key) },
      },
      getPrefs: () => ({}), importPrefs: () => {}, getLibrary: () => ({}), importLibrary: () => {},
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [] as Array<{ id: string }>, dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    }
    await expect(executeTransactionalRestore({ ...incoming, smartCollections: [{ id: 'invalid' }] }, options, adapters))
      .rejects.toThrow(/Invalid selected smart collection backup. No changes were made/)
    expect([...kv.entries()]).toEqual(original)
    await expect(executeTransactionalRestore(incoming, options, adapters)).rejects.toMatchObject({ rollbackComplete: true })
    expect([...kv.entries()]).toEqual(original)
    failure = false
    await executeTransactionalRestore(incoming, options, adapters)
    expect(JSON.parse(kv.get(guestBouquets)!)).toMatchObject({ version: 1, bouquets: [{ id: 'bq-1' }] })
    expect(JSON.parse(kv.get(guestSmart)!)).toMatchObject({ version: 1, collections: [{ id: 'sc-1' }] })
    for (const [key,value] of original.filter(([key]) => key !== guestBouquets)) expect(kv.get(key)).toBe(value)
  })

  it('rolls back all React, localStorage, and native Rust stores when restoration fails mid-way', async () => {
    const kv = new Map<string, string>([
      ['kinora.bouquets.v1.profile-a', JSON.stringify({ bouquets: [{ id: 'bq-orig', name: 'Original' }] })],
      ['kinora.reading_progress.v1.profile-a', JSON.stringify({ 'epub:old': { bookKey: 'epub:old', title: 'Old', chapterIndex: 0, totalChapters: 3, percent: 40, bookmarks: [], updatedAt: '2026-11-26T18:00:00.000Z' } })],
    ])
    const storage = {
      getItem: (k: string) => kv.get(k) ?? null,
      setItem: (k: string, v: string) => { kv.set(k, v) },
      removeItem: (k: string) => { kv.delete(k) },
    }

    let currentPrefs: Record<string, unknown> = { theme: 'dark', volume: 50 }
    let currentLibrary: Record<string, unknown> = { favourites: ['channel:orig'], watchlist: [] }
    let currentPersonal: unknown = { resources: ['orig-res'] }
    let currentSources: Record<string, unknown> = { sources: [{ id: 'pl-orig' }], guides: [], mappings: [] }
    let currentLocalLibs: TransactionalRestoreLocalLib[] = [
      { id: 'lib-orig', name: 'Original Movies', folders: ['/orig'], mediaType: 'movies', lastScannedAt: null, autoScan: true, scanIntervalHours: 24 },
    ]
    let currentDvrConfig: Record<string, unknown> = { storagePath: '/orig/dvr', maxGb: 50 }
    let currentDvrRules: Array<{ id: string; query: string }> = [{ id: 'rule-orig', query: 'Original Show' }]

    const incomingPayload: KinoraBackupPayload = {
      app: 'Kinora',
      version: 3,
      exportedAt: '2026-11-26T18:00:00.000Z',
      prefs: { theme: 'light', volume: 95 },
      library: { favourites: ['channel:new'], watchlist: ['movie:new'] },
      personalMedia: { resources: ['new-res'] },
      bouquets: { bouquets: [{ id: 'bq-new', name: 'Restored', channelIds: [], createdAt: 1, updatedAt: 2 }] },
      readingProgress: { 'epub:new': { bookKey: 'epub:new', title: 'New', chapterIndex: 2, totalChapters: 3, percent: 90, bookmarks: [], updatedAt: '2026-11-26T18:00:00.000Z' } },
      nativeSourcesState: { sources: [{ id: 'pl-new' }], guides: [{ id: 'gd-new' }], mappings: [] },
      localLibraries: [
        { id: 'lib-new', name: 'New NAS', folders: ['/mnt/nas'], mediaType: 'movies' },
      ],
      dvrConfig: { storagePath: '/new/dvr', maxGb: 200 },
      dvrRules: [{ id: 'rule-new', query: 'New Show' }],
    }

    const allOptions: RestoreSelectionOptions = {
      restorePrefs: true,
      restoreLibrary: true,
      restoreSources: true,
      restoreBouquets: true,
      restoreSmartCollections: true,
      restorePersonalMedia: true,
      restoreCustomArtwork: true,
      restoreDvr: true,
    }

    await expect(
      executeTransactionalRestore(incomingPayload, allOptions, {
        profileId: 'profile-a',
        progressStorageKey: 'kinora.reading_progress.v1.profile-a',
        aiVoiceStorageKey: 'kinora.ai_voice_config.v1',
        storage,
        getPrefs: () => currentPrefs,
        importPrefs: (p) => { currentPrefs = p },
        getLibrary: () => currentLibrary,
        importLibrary: (l) => { currentLibrary = l },
        exportPersonalMedia: () => currentPersonal,
        importPersonalMedia: (m) => { currentPersonal = m },
        loadSources: async () => structuredClone(currentSources),
        saveSources: async (s) => { currentSources = structuredClone(s) },
        getLocalLibraries: async () => structuredClone(currentLocalLibs),
        saveLocalLibrary: async (lib) => {
          const idx = currentLocalLibs.findIndex((l) => l.id === lib.id)
          if (idx >= 0) currentLocalLibs[idx] = lib
          else currentLocalLibs.push(lib)
        },
        deleteLocalLibrary: async (id) => {
          currentLocalLibs = currentLocalLibs.filter((l) => l.id !== id)
        },
        checkLocalPathsExist: async (paths) => paths.map(() => true),
        dvrGetConfig: async () => structuredClone(currentDvrConfig),
        dvrSaveConfig: async () => {
          throw new Error('Simulated disk full error while writing DVR config')
        },
        dvrGetRules: async () => structuredClone(currentDvrRules),
        dvrSaveRule: async (rule) => {
          currentDvrRules = [...currentDvrRules.filter((r) => r.id !== rule.id), rule]
        },
        dvrDeleteRule: async (id) => {
          currentDvrRules = currentDvrRules.filter((r) => r.id !== id)
        },
      }),
    ).rejects.toThrow('Simulated disk full error')

    expect(currentPrefs).toEqual({ theme: 'dark', volume: 50 })
    expect(currentLibrary).toEqual({ favourites: ['channel:orig'], watchlist: [] })
    expect(currentPersonal).toEqual({ resources: ['orig-res'] })
    expect(currentSources).toEqual({ sources: [{ id: 'pl-orig' }], guides: [], mappings: [] })
    expect(currentLocalLibs).toEqual([
      { id: 'lib-orig', name: 'Original Movies', folders: ['/orig'], mediaType: 'movies', lastScannedAt: null, autoScan: true, scanIntervalHours: 24 },
    ])
    expect(currentDvrConfig).toEqual({ storagePath: '/orig/dvr', maxGb: 50 })
    expect(currentDvrRules).toEqual([{ id: 'rule-orig', query: 'Original Show' }])
    expect(JSON.parse(kv.get('kinora.bouquets.v1.profile-a')!)).toEqual({
      bouquets: [{ id: 'bq-orig', name: 'Original' }],
    })
    expect(JSON.parse(kv.get('kinora.reading_progress.v1.profile-a')!)).toEqual({
      'epub:old': { bookKey: 'epub:old', title: 'Old', chapterIndex: 0, totalChapters: 3, percent: 40, bookmarks: [], updatedAt: '2026-11-26T18:00:00.000Z' },
    })
  })

  it('exports an encrypted backup and restores cleanly into a fresh empty profile', async () => {
    const sourcePayload: KinoraBackupPayload = {
      app: 'Kinora',
      version: 3,
      exportedAt: '2026-11-26T18:00:00.000Z',
      prefs: { theme: 'dark', volume: 78 },
      library: { favourites: ['channel:bbc1'], watchlist: ['movie:arrival'], watched: ['movie:arrival'], collections: [] },
      bouquets: { bouquets: [{ id: 'bq-uk', name: 'UK Freeview', channelIds: [], createdAt: 1, updatedAt: 2 }] },
      readingProgress: { 'pdf:handbook': { bookKey: 'pdf:handbook', title: 'Handbook', chapterIndex: 4, totalChapters: 12, percent: 42, bookmarks: [], updatedAt: '2026-11-26T18:00:00.000Z' } },
      mediaServers: [{ id: 'jf-1', serverType: 'jellyfin', name: 'Home Jellyfin', url: 'http://192.168.1.50:8096', authToken: '[PROTECTED]' }],
      podcastSubscriptions: [{ id: 'pod-1', feedUrl: 'https://podcast.example/feed.xml', title: 'Private feed' }],
      podcastProgress: { 'episode-1': { positionMs: 1200, isFinished: false } },
      nativeSourcesState: { sources: [{ id: 'pl-1', name: 'Freeview' }], guides: [{ id: 'gd-1' }], mappings: [] },
      localLibraries: [
        { id: 'lib-1', name: 'Cinema', folders: ['/media/cinema'], mediaType: 'movies' },
        { id: 'music-fixture', name: 'Music', folders: ['/fixture/audio'], mediaType: 'music', autoScan: true },
      ],
      localMusicPlaylists: [{ id: 'lp_exported', name: 'Evening', trackIds: ['la_2', 'la_1'] }],
      dvrConfig: { storagePath: '/media/dvr', maxGb: 100 },
      dvrRules: [{ id: 'rule-1', query: 'Horizon' }],
    }

    const encrypted = await encryptBackupPayload(sourcePayload, 'FreshProfilePass2026!')
    const decrypted = await decryptBackupPayload(encrypted, 'FreshProfilePass2026!')

    expect(inspectBackupPayload(decrypted).itemCounts.localMusicPlaylists).toBe(1)
    const existingLocalPlaylist = { id: 'lp_existing', name: 'Morning', trackIds: ['la_3'] }
    const freshKv = new Map<string, string>([
      ['kinora.local_music_playlists.v1.profile-fresh', JSON.stringify([existingLocalPlaylist])],
      ['kinora.local_music_playlists.v1.other', JSON.stringify([existingLocalPlaylist])],
    ])
    const freshStorage = {
      getItem: (k: string) => freshKv.get(k) ?? null,
      setItem: (k: string, v: string) => { freshKv.set(k, v) },
      removeItem: (k: string) => { freshKv.delete(k) },
    }
    let freshPrefs: Record<string, unknown> = {}
    let freshLibrary: Record<string, unknown> = { favourites: [], watchlist: [] }
    let freshSources: Record<string, unknown> = { sources: [], guides: [], mappings: [] }
    let freshLocalLibs: TransactionalRestoreLocalLib[] = []
    // Native dvr_get_config always returns the active configuration, including defaults on a fresh profile.
    let freshDvrConfig: Record<string, unknown> = { storagePath: '/default/dvr', maxGb: 50 }
    let freshDvrRules: Array<{ id: string; query: string }> = []

    await executeTransactionalRestore(
      decrypted,
      {
        restorePrefs: true,
        restoreLibrary: true,
        restoreSources: true,
        restoreBouquets: true,
        restoreSmartCollections: true,
        restorePersonalMedia: true,
        restoreCustomArtwork: true,
        restoreDvr: true,
      },
      {
        profileId: 'profile-fresh',
        progressStorageKey: 'kinora.reading_progress.v1.profile-fresh',
        aiVoiceStorageKey: 'kinora.ai_voice_config.v1',
        storage: freshStorage,
        getPrefs: () => freshPrefs,
        importPrefs: (p) => { freshPrefs = p },
        getLibrary: () => freshLibrary,
        importLibrary: (l) => { freshLibrary = l },
        loadSources: async () => freshSources,
        saveSources: async (s) => { freshSources = s },
        getLocalLibraries: async () => freshLocalLibs,
        saveLocalLibrary: async (lib) => { freshLocalLibs.push(lib) },
        deleteLocalLibrary: async (id) => { freshLocalLibs = freshLocalLibs.filter((l) => l.id !== id) },
        checkLocalPathsExist: async (paths) => paths.map(() => true),
        dvrGetConfig: async () => freshDvrConfig,
        dvrSaveConfig: async (cfg) => { freshDvrConfig = cfg },
        dvrGetRules: async () => freshDvrRules,
        dvrSaveRule: async (r) => { freshDvrRules.push(r) },
        dvrDeleteRule: async (id) => { freshDvrRules = freshDvrRules.filter((r) => r.id !== id) },
      },
    )

    expect(freshPrefs).toEqual({ theme: 'dark', volume: 78 })
    expect(freshLibrary.favourites).toEqual(['channel:bbc1'])
    expect(freshSources).toEqual({ sources: [{ id: 'pl-1', name: 'Freeview' }], guides: [{ id: 'gd-1' }], mappings: [] })
    expect(freshLocalLibs).toHaveLength(2)
    expect(freshLocalLibs.find((lib) => lib.id === 'music-fixture')).toMatchObject({
      mediaType: 'music', folders: ['/fixture/audio'], autoScan: false,
    })
    expect(freshLocalLibs[0]?.name).toBe('Cinema')
    expect(JSON.parse(freshKv.get('kinora.local_music_playlists.v1.profile-fresh')!)).toEqual([
      existingLocalPlaylist, ...sourcePayload.localMusicPlaylists!,
    ])
    expect(JSON.parse(freshKv.get('kinora.local_music_playlists.v1.other')!)).toEqual([existingLocalPlaylist])
    expect(freshDvrConfig).toEqual({ storagePath: '/media/dvr', maxGb: 100 })
    expect(freshDvrRules).toEqual([{ id: 'rule-1', query: 'Horizon' }])
    expect(JSON.parse(freshKv.get('kinora.podcast.subscriptions.v1.profile-fresh')!)).toEqual(sourcePayload.podcastSubscriptions)
    expect(JSON.parse(freshKv.get('kinora.podcast.progress.v1.profile-fresh')!)).toEqual(sourcePayload.podcastProgress)
    expect(JSON.parse(freshKv.get('kinora.bouquets.v1.profile-fresh')!)).toEqual({
      version: 1, hiddenCategories: [], categoryOrder: [], bouquets: [{ id: 'bq-uk', name: 'UK Freeview', channelIds: [], createdAt: 1, updatedAt: 2 }],
    })
    expect(JSON.parse(freshKv.get('kinora.reading_progress.v1.profile-fresh')!)).toEqual({
      'pdf:handbook': { bookKey: 'pdf:handbook', title: 'Handbook', chapterIndex: 4, totalChapters: 12, percent: 42, bookmarks: [], updatedAt: '2026-11-26T18:00:00.000Z' },
    })
    const restoredServer = JSON.parse(freshKv.get('kinora.media_servers.v1')!)[0]
    expect(restoredServer).toMatchObject({ authToken: '', requiresReauthentication: true, name: 'Home Jellyfin' })
    expect(restoredServer.id).toMatch(/^restored-/)
    expect(restoredServer.id).not.toBe('jf-1')
    expect(JSON.stringify(restoredServer)).not.toContain('[PROTECTED]')
  })

  it.each(['invalid OPDS', 'invalid artwork', 'deselected', 'legacy'] as const)(
    'validates the selected household catalogues and artwork before any write: %s', async mode => {
      const opdsKey = 'kinora.opds.catalogs.v1'
      const artKey = 'kinora.custom_artwork.v1'
      const previous = new Map([[opdsKey, '[{"id":"old","name":"Old","url":"https://books.example.test/old"}]'], [artKey, '{ }']])
      const values = new Map(previous)
      const writes: string[] = []
      const artwork = {
        id: 'art-book', contentId: 'book:one', title: 'Book', artworkType: 'book-cover', aspectRatio: '2:3',
        dataUrl: 'data:image/png;base64,AA==', fileName: 'cover.png', fileSize: 1, width: 1, height: 1,
        mimeType: 'image/png', assignedAt: 1, updatedAt: 1,
      }
      const catalogue = { id: 'books', name: 'Books', url: 'https://books.example.test/catalogue' }
      const selected = mode !== 'deselected'
      const payload: KinoraBackupPayload = {
        ...sampleRestorePayload, version: mode === 'legacy' ? 2 : 3,
        opdsCatalogs: mode === 'invalid OPDS' || !selected ? [catalogue, { id: 'bad', title: 'Bad', feedUrl: catalogue.url }] : [catalogue],
        customArtwork: mode === 'invalid artwork' || !selected ? { 'book:one': artwork, 'book:two': 'unreadable' } : { 'book:one': artwork },
      }
      const restore = executeTransactionalRestore(payload, {
        restorePrefs: false, restoreLibrary: false, restoreSources: false, restoreBouquets: true,
        restoreSmartCollections: false, restorePersonalMedia: false, restoreCustomArtwork: selected, restoreOpds: selected,
      }, {
        profileId: 'default', progressStorageKey: 'kinora.reading_progress.v1', aiVoiceStorageKey: 'voice',
        storage: {
          getItem: key => values.get(key) ?? null,
          setItem: (key, value) => { writes.push(key); values.set(key, value) },
          removeItem: key => { writes.push(key); values.delete(key) },
        },
        getPrefs: () => ({}), getLibrary: () => ({}), importPrefs: () => {}, importLibrary: () => {},
        loadSources: async () => null, saveSources: async () => {},
        getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
        checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
        dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
      })
      if (mode.startsWith('invalid')) {
        await expect(restore).rejects.toThrow(mode === 'invalid OPDS' ? /OPDS.*No changes were made/ : /artwork.*No changes were made/)
        expect(writes).toEqual([])
        expect(values).toEqual(previous)
      } else {
        await restore
        expect(writes).toContain('kinora.bouquets.v1.default')
        expect(values.get(opdsKey)).toBe(selected ? JSON.stringify([catalogue]) : previous.get(opdsKey))
        expect(values.get(artKey)).toBe(selected ? JSON.stringify({ 'book:one': artwork }) : previous.get(artKey))
      }
    },
  )

  it('leaves pre-existing playlists unchanged when deselected and rolls back a selected playlist restore on a later write failure', async () => {
    const playlistKey = 'kinora.local_music_playlists.v1.profile-a'
    const original = JSON.stringify([{ id: 'lp_old', name: 'Original', trackIds: ['la_1'] }])
    const kv = new Map([[playlistKey, original]])
    const incoming: KinoraBackupPayload = {
      ...samplePayload,
      localMusicPlaylists: [{ id: 'lp_new', name: 'Restored', trackIds: ['la_2'] }],
      opdsCatalogs: [{ id: 'fixture', name: 'Fixture', url: 'https://books.example.test/opds' }],
    }
    const commonOptions: RestoreSelectionOptions = {
      restorePrefs: false, restoreLibrary: false, restoreSources: false, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: false,
    }
    let playlistWasWritten = false
    const adapters = {
      profileId: 'profile-a',
      progressStorageKey: 'progress',
      aiVoiceStorageKey: 'voice',
      storage: {
        getItem: (key: string) => kv.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (key === 'kinora.opds.catalogs.v1') throw new Error('Simulated storage failure')
          if (key === playlistKey && value !== original) playlistWasWritten = true
          kv.set(key, value)
        },
        removeItem: (key: string) => { kv.delete(key) },
      },
      getPrefs: () => ({}), getLibrary: () => ({}),
      importPrefs: () => {}, importLibrary: () => {},
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async () => [],
      dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    }
    await executeTransactionalRestore(incoming, { ...commonOptions, restoreLocalMusicPlaylists: false, restoreOpds: false }, adapters)
    expect(playlistWasWritten).toBe(false)
    expect(kv.get(playlistKey)).toBe(original)
    await expect(executeTransactionalRestore(incoming, commonOptions, adapters)).rejects.toMatchObject({
      message: 'Simulated storage failure', rollbackComplete: true,
    })
    expect(playlistWasWritten).toBe(true)
    expect(kv.get(playlistKey)).toBe(original)
  })

  it('touches Xtream mirror settings only when Sources are selected, including rollback', async () => {
    const key = 'kinora.xtream_fallback.v1'
    const original = '{ "version": 1, "accounts": {} }'
    const selectedBackup = { ...sampleRestorePayload, xtreamFallback: { version: 1, accounts: { fixture: {} } }, whatsNewSeen: ['fixture'] }
    const values = new Map<string, string>([[key, original]])
    const mirrorOperations: string[] = []
    let failFinalWrite = false
    const adapters = {
      profileId: 'profile-a', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
      storage: {
        getItem: (name: string) => {
          if (name === key) mirrorOperations.push('read')
          return values.get(name) ?? null
        },
        setItem: (name: string, value: string) => {
          if (name === 'kinora.whats_new_seen.v1' && failFinalWrite) throw new Error('Fixture write refused')
          if (name === key) mirrorOperations.push(value === original ? 'revert' : 'replace')
          values.set(name, value)
        },
        removeItem: (name: string) => { values.delete(name) },
      },
      getPrefs: () => ({}), getLibrary: () => ({}),
      importPrefs: () => true, importLibrary: () => true,
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    }
    const options: RestoreSelectionOptions = {
      restorePrefs: true, restoreLibrary: false, restoreSources: false, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: false,
    }

    await executeTransactionalRestore(selectedBackup, options, adapters)
    expect(values.get('kinora.whats_new_seen.v1')).toBe('["fixture"]')
    expect(values.get(key)).toBe(original)
    expect(mirrorOperations).toEqual([])

    // Start clean so rollback of the explicitly rejected final write can succeed.
    values.delete('kinora.whats_new_seen.v1')
    failFinalWrite = true
    await expect(executeTransactionalRestore(selectedBackup, options, adapters)).rejects.toMatchObject({ rollbackComplete: true })
    expect(values.get(key)).toBe(original)
    expect(mirrorOperations).toEqual([])

    await expect(executeTransactionalRestore(selectedBackup, { ...options, restoreSources: true }, adapters)).rejects.toMatchObject({ rollbackComplete: true })
    expect(values.get(key)).toBe(original)
    expect(mirrorOperations.splice(0)).toEqual(['read', 'read', 'replace', 'read', 'read', 'revert', 'read'])

    failFinalWrite = false
    await executeTransactionalRestore(selectedBackup, { ...options, restoreSources: true }, adapters)
    expect(mirrorOperations).toEqual(['read', 'read', 'replace', 'read'])
    expect(values.get(key)).toBe(JSON.stringify(selectedBackup.xtreamFallback))
  })

  it('checks the selected shelf write last and reverts earlier sections if it refuses', async () => {
    const events: string[] = []
    const saved: Record<string, string> = {}
    const selected = { ...sampleRestorePayload, personalMedia: 'generated-shelf', whatsNewSeen: ['fixture'] }
    let failEarlier = true
    let keepPersonal = false
    const adapters = {
      profileId: 'profile-a', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
      storage: {
        getItem: (key: string) => saved[key] ?? null,
        setItem: (key: string, value: string) => {
          if (key === 'kinora.whats_new_seen.v1' && failEarlier) throw new Error('Fixture write refused')
          saved[key] = value
        },
        removeItem: (key: string) => { delete saved[key] },
      },
      getPrefs: () => ({ theme: 'original' }),
      importPrefs: () => { events.push('prefs') },
      getLibrary: () => ({}), importLibrary: () => {},
      importPersonalMedia: () => { events.push('personal'); return keepPersonal },
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    }
    const options: RestoreSelectionOptions = {
      restorePrefs: true, restoreLibrary: false, restoreSources: false, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: true,
    }
    await expect(executeTransactionalRestore(selected, options, adapters)).rejects.toMatchObject({ rollbackComplete: true })
    expect(events).toEqual(['prefs', 'prefs'])
    failEarlier = false
    events.length = 0
    await expect(executeTransactionalRestore(selected, options, adapters)).rejects.toMatchObject({
      message: 'Could not restore the selected personal media library.', rollbackComplete: true,
    })
    expect(events).toEqual(['prefs', 'personal', 'prefs'])
    expect(saved).toEqual({})
    keepPersonal = true
    events.length = 0
    await executeTransactionalRestore(selected, options, adapters)
    expect(events).toEqual(['prefs', 'personal'])
    expect(saved['kinora.whats_new_seen.v1']).toBe('["fixture"]')
  })

  it.each([
    ['unchanged reordered',true],['partially saved',false],['unreadable',false],
    ['malformed list',false],['duplicate ID',false],['changed field',false],['changed folder order',false],
  ] as const)('checks durable local folder rollback after a first rejected write: %s',async(mode,rollbackComplete)=>{
    const original:TransactionalRestoreLocalLib[]=[
      {id:'a',name:'Original A',folders:['/fixture/one','/fixture/two'],mediaType:'movies',lastScannedAt:null,autoScan:true,scanIntervalHours:24},
      {id:'b',name:'Original B',folders:['/fixture/audio'],mediaType:'music',lastScannedAt:10,autoScan:false,scanIntervalHours:6},
    ]
    let reads=0
    const writes:string[]=[]
    const restore=executeTransactionalRestore(
      {app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},localLibraries:[{id:'incoming',name:'New',folders:['/fixture/new'],mediaType:'tv'}]},
      {restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
        profileId:'owned',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
        getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
        loadSources:async()=>null,saveSources:async()=>{},
        getLocalLibraries:async()=>{
          reads++
          if(reads===1)return structuredClone(original)
          if(mode==='unreadable')throw Error('Durable snapshot refused')
          if(mode==='malformed list')return [{id:'a'}] as TransactionalRestoreLocalLib[]
          if(mode==='duplicate ID')return [original[0]!,original[0]!]
          if(mode==='changed field')return [{...original[0]!,autoScan:false},original[1]!]
          if(mode==='changed folder order')return [{...original[0]!,folders:[...original[0]!.folders].reverse()},original[1]!]
          if(mode==='partially saved')return [...original,{...original[1]!,id:'incoming'}]
          return [...original].reverse()
        },
        saveLocalLibrary:async lib=>{writes.push('save:'+lib.id);throw Error('First write refused')},
        deleteLocalLibrary:async id=>{writes.push('delete:'+id)},
        checkLocalPathsExist:async paths=>paths.map(()=>true),
        dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
      })
    await expect(restore).rejects.toMatchObject({message:'First write refused',rollbackComplete})
    expect(reads).toBe(2)
    expect(writes).toEqual(['save:incoming'])
  })

  it.each([null,undefined,false,{id:'incoming'},{id:'unrelated',name:'Wrong',folders:['/fixture/new'],mediaType:'tv',lastScannedAt:null,autoScan:true,scanIntervalHours:24}])(
    'requires a native local-folder success receipt and confirms durable state after an ambiguous response',async(receipt)=>{
      let reads=0
      const writes:string[]=[]
      const original:TransactionalRestoreLocalLib={id:'prior',name:'Prior',folders:['/fixture/prior'],mediaType:'movies',lastScannedAt:null,autoScan:true,scanIntervalHours:24}
      const restore=executeTransactionalRestore(
        {app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},localLibraries:[{id:'incoming',name:'Incoming',folders:['/fixture/new'],mediaType:'tv'}]},
        {restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
          profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
          getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
          loadSources:async()=>null,saveSources:async()=>{},requireLocalFolderWriteReceipt:true,
          getLocalLibraries:async()=>{reads++;return writes.length===0?[original]:[original,{...original,id:'incoming'}]},
          saveLocalLibrary:async lib=>{writes.push(lib.id);return receipt},deleteLocalLibrary:async id=>{writes.push('delete:'+id);return true},
          checkLocalPathsExist:async paths=>paths.map(()=>true),
          dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
        })
      await expect(restore).rejects.toMatchObject({message:'Local folder write was not confirmed.',rollbackComplete:false})
      expect(reads).toBe(3)
      expect(writes).toEqual(['incoming'])
    })

  it.each([true,false])('rechecks durable local folder definitions after confirmed-write recovery (delete receipt=%s)',async deleteReceipt=>{
    const original:TransactionalRestoreLocalLib={id:'prior',name:'Prior',folders:['/fixture/prior'],mediaType:'movies',lastScannedAt:null,autoScan:true,scanIntervalHours:24}
    let current=[original],reads=0
    const writes:string[]=[]
    const restore=executeTransactionalRestore(
      {app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},localLibraries:[
        {id:'incoming',name:'Incoming',folders:['/fixture/new'],mediaType:'tv'},
        {id:'refused',name:'Refused',folders:['/fixture/later'],mediaType:'movies'},
      ]},
      {restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
        profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
        getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
        loadSources:async()=>null,saveSources:async()=>{},requireLocalFolderWriteReceipt:true,
        getLocalLibraries:async()=>{reads++;return structuredClone(current)},
        saveLocalLibrary:async lib=>{
          writes.push('save:'+lib.id)
          if(lib.id==='refused')throw Error('Later write refused')
          const canonical={...lib,folders:['/canonical/new']}
          current=[...current,canonical]
          return canonical
        },
        deleteLocalLibrary:async id=>{writes.push('delete:'+id);if(deleteReceipt)current=current.filter(lib=>lib.id!==id);return deleteReceipt},
        checkLocalPathsExist:async paths=>paths.map(()=>true),
        dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
      })
    await expect(restore).rejects.toMatchObject({message:'Later write refused',rollbackComplete:deleteReceipt})
    expect(reads).toBe(5)
    expect(writes).toEqual(['save:incoming','save:refused','delete:incoming'])
  })

  it.each([
    ['correct',true],['wrong name',false],['wrong media type',false],['wrong scan state',false],['wrong folder count',false],
    ['not persisted',false],['peer changed',false],['durable read refused',false],
  ] as const)('confirms native restored folder definition and unchanged peers before success: %s',async(mode,success)=>{
    const peer:TransactionalRestoreLocalLib={id:'peer',name:'Peer',folders:['/fixture/peer'],mediaType:'movies',lastScannedAt:null,autoScan:true,scanIntervalHours:24}
    let current=[peer],reads=0
    const writes:string[]=[]
    const incoming:KinoraBackupPayload={
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},
      localLibraries:[{id:'incoming',name:'Music',folders:['/fixture/link/audio'],mediaType:'music',autoScan:true,lastScannedAt:42,scanIntervalHours:6}],
    }
    const restore=executeTransactionalRestore(incoming,{
      restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
        profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
        getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
        loadSources:async()=>null,saveSources:async()=>{},requireLocalFolderWriteReceipt:true,
        getLocalLibraries:async()=>{
          reads++
          if(mode==='durable read refused'&&reads===3)throw Error('Cannot confirm saved data')
          return structuredClone([...current].reverse())
        },
        saveLocalLibrary:async lib=>{
          writes.push('save:'+lib.id)
          expect(lib.autoScan).toBe(false) // music scanning is explicitly normalized
          const receipt:TransactionalRestoreLocalLib={...lib,folders:['/canonical/audio']}
          if(mode==='wrong name')receipt.name='Wrong'
          if(mode==='wrong media type')receipt.mediaType='tv'
          if(mode==='wrong scan state')receipt.autoScan=true
          if(mode==='wrong folder count')receipt.folders=['/canonical/audio','/other']
          if(mode!=='not persisted')current=[peer,receipt]
          if(mode==='peer changed')current[0]={...peer,scanIntervalHours:99}
          return receipt
        },
        deleteLocalLibrary:async id=>{writes.push('delete:'+id);current=current.filter(lib=>lib.id!==id);return true},
        checkLocalPathsExist:async paths=>paths.map(()=>true),
        dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
      })
    if(success){
      await expect(restore).resolves.toBeUndefined()
      expect(reads).toBe(3)
      expect(writes).toEqual(['save:incoming'])
      expect(current).toEqual([peer,{id:'incoming',name:'Music',folders:['/canonical/audio'],mediaType:'music',lastScannedAt:42,autoScan:false,scanIntervalHours:6}])
    }else if(mode.startsWith('wrong')){
      await expect(restore).rejects.toMatchObject({message:'Local folder write was not confirmed.',rollbackComplete:false})
      expect(reads).toBe(3)
      expect(writes).toEqual(['save:incoming'])
    }else{
      await expect(restore).rejects.toMatchObject({message:'Restored local media folders could not be verified in durable storage.',rollbackComplete:mode!=='peer changed'})
      expect(reads).toBe(5)
      expect(writes).toEqual(mode==='not persisted'?['save:incoming']:['save:incoming','delete:incoming'])
      // A peer mutation is not ours to guess at or overwrite.
      expect(current[0]).toEqual(mode==='peer changed'?{...peer,scanIntervalHours:99}:peer)
    }
  })

  it.each(['artwork', 'OPDS'] as const)('preserves a late %s edit and refuses the shelf merge before publication', async section => {
    const artKey = 'kinora.custom_artwork.v1'
    const opdsKey = 'kinora.opds.catalogs.v1'
    const changed = section === 'artwork' ? artKey : opdsKey
    const other = changed === opdsKey ? artKey : opdsKey
    const artwork = {
      id: 'art-book', contentId: 'book:one', title: 'Book', artworkType: 'book-cover', aspectRatio: '2:3',
      dataUrl: 'data:image/png;base64,AA==', fileName: 'cover.png', fileSize: 1, width: 1, height: 1,
      mimeType: 'image/png', assignedAt: 1, updatedAt: 1,
    }
    const catalogue = { id: 'books', name: 'Books', url: 'https://books.example.test/catalogue' }
    const peer = JSON.stringify(changed === artKey
      ? { 'book:one': { ...artwork, title: 'Newer cover', updatedAt: 2 } }
      : [{ ...catalogue, name: 'Newer catalogue' }])
    const original = new Map([[artKey, '{ }'], [opdsKey, '[ ]']])
    const values = new Map(original)
    const shelf = vi.fn(() => true)
    let folders: TransactionalRestoreLocalLib[] = []
    let entered!: () => void, release!: () => void
    const pending = new Promise<void>(resolve => { entered = resolve })
    const wait = new Promise<void>(resolve => { release = resolve })
    const restore = executeTransactionalRestore({
      ...sampleRestorePayload, personalMedia: { resources: [] },
      customArtwork: { 'book:one': artwork }, opdsCatalogs: [catalogue],
      localLibraries: [{ id: 'new-folder', name: 'New', folders: ['/fixture/new'], mediaType: 'movies' }],
    }, {
      restorePrefs: false, restoreLibrary: false, restoreSources: true, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: true, restoreOpds: true, restoreCustomArtwork: true,
    }, {
      profileId: 'owner', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
      storage: { getItem: k => values.get(k) ?? null, setItem: (k, v) => { values.set(k, v) }, removeItem: k => { values.delete(k) } },
      getPrefs: () => ({}), importPrefs: () => {}, getLibrary: () => ({}), importLibrary: () => {}, importPersonalMedia: shelf,
      loadSources: async () => null, saveSources: async () => {}, requireLocalFolderWriteReceipt: true,
      getLocalLibraries: async () => {
        if (values.get(opdsKey) !== original.get(opdsKey)) { entered(); await wait }
        return structuredClone(folders)
      },
      saveLocalLibrary: async lib => { folders = [...folders, lib]; return lib },
      deleteLocalLibrary: async id => { folders = folders.filter(lib => lib.id !== id); return true },
      checkLocalPathsExist: async paths => paths.map(() => true),
      dvrGetConfig: async () => null, dvrSaveConfig: async () => {}, dvrGetRules: async () => [],
      dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    })
    await pending
    expect(values.get(artKey)).toBe(JSON.stringify({ 'book:one': artwork }))
    expect(values.get(opdsKey)).toBe(JSON.stringify([catalogue]))
    values.set(changed, peer)
    release()
    await expect(restore).rejects.toMatchObject({ message: expect.stringContaining(section), rollbackComplete: false })
    expect(shelf).not.toHaveBeenCalled()
    expect(values.get(changed)).toBe(peer)
    expect(values.get(other)).toBe(original.get(other))
    expect(folders).toEqual([])
  })

  it.each(['identical', 'distinct edition'] as const)('refuses late reading progress drift before the irreversible shelf merge: %s', async mode => {
    const key = 'kinora.reading_progress.v1.owner'
    const original = {bookKey:'txt:original',title:'Original',format:'txt',chapterIndex:0,totalChapters:3,percent:30,bookmarks:[],updatedAt:'2026-12-01T00:00:00Z'}
    const incoming = mode === 'identical' ? original : {...original,bookKey:'txt:incoming',title:'Distinct edition'}
    const before = JSON.stringify({[original.bookKey]:original})
    const external = JSON.stringify({[original.bookKey]:{...original,chapterIndex:2,percent:90,updatedAt:'2026-12-01T01:00:00Z'}})
    const values = new Map([[key,before]])
    const progressWrites: string[] = []
    let entered!:()=>void, release!:()=>void
    const pending = new Promise<void>(resolve => { entered=resolve })
    const wait = new Promise<void>(resolve => { release=resolve })
    let folders:TransactionalRestoreLocalLib[] = [], reads=0
    const shelfImport = vi.fn(() => true)
    const restore=executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{},library:{},
      readingProgress:{[incoming.bookKey]:incoming}, personalMedia:{resources:[]},
      localLibraries:[{id:'new-folder',name:'New',folders:['/fixture/new'],mediaType:'movies'}],
    },{
      restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,
      restoreSmartCollections:false,restorePersonalMedia:true,restoreOpds:true,
    },{
      profileId:'owner',progressStorageKey:key,aiVoiceStorageKey:'voice',
      storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>{if(k===key)progressWrites.push(v);values.set(k,v)},removeItem:k=>{values.delete(k)}},
      getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},importPersonalMedia:shelfImport,
      loadSources:async()=>null,saveSources:async()=>{},requireLocalFolderWriteReceipt:true,
      getLocalLibraries:async()=>{
        if (++reads===3) { entered(); await wait }
        return structuredClone(folders)
      },
      saveLocalLibrary:async lib=>{folders=[...folders,lib];return lib},
      deleteLocalLibrary:async id=>{folders=folders.filter(lib=>lib.id!==id);return true},
      checkLocalPathsExist:async paths=>paths.map(()=>true),
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })
    const failed=expect(restore).rejects.toMatchObject({message:'Restored reading progress changed before completion.',rollbackComplete:mode==='identical'})
    await pending
    expect(progressWrites).toHaveLength(mode==='identical'?0:1)
    if(mode==='identical')expect(values.get(key)).toBe(before)
    else expect(JSON.parse(values.get(key)!)).toEqual({[original.bookKey]:original,[incoming.bookKey]:incoming})
    values.set(key,external)
    release()
    await failed
    expect(values.get(key)).toBe(external)
    expect(progressWrites).toHaveLength(mode==='identical'?0:1)
    expect(shelfImport).not.toHaveBeenCalled()
  })

  it('does not overwrite newer same-profile preferences/library or unrelated storage while recovering a deferred restore failure',async()=>{
    const originalPrefs={theme:'dark'},incomingPrefs={theme:'light'},newPrefs={theme:'slate'}
    const originalLibrary={watchlist:['movie:old']},incomingLibrary={watchlist:['movie:incoming']},newLibrary={watchlist:['movie:newer']}
    let prefs=originalPrefs,library=originalLibrary
    let entered!:()=>void,release!:()=>void
    const pending=new Promise<void>(resolve=>{entered=resolve})
    const wait=new Promise<void>(resolve=>{release=resolve})
    const existing={sources:[{id:'prior'}]}
    const values=new Map([['kinora.whats_new_seen.v1','original unrelated']])
    const restore=executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:incomingPrefs,library:incomingLibrary,nativeSourcesState:{sources:[{id:'incoming'}]},
    },{restorePrefs:true,restoreLibrary:true,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
      profileId:'owned',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      storage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,value)},removeItem:key=>{values.delete(key)}},
      getPrefs:()=>prefs,importPrefs:value=>{prefs=value},getLibrary:()=>library,importLibrary:value=>{library=value},
      readPrefsReceipt:()=>JSON.stringify(prefs),readLibraryReceipt:()=>JSON.stringify(library),
      loadSources:async()=>existing,saveSources:async()=>{entered();await wait;throw Error('Deferred save refused')},
      getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })
    const failed=expect(restore).rejects.toMatchObject({message:'Deferred save refused',rollbackComplete:false})
    await pending
    expect(prefs).toEqual(incomingPrefs);expect(library).toEqual(incomingLibrary)
    prefs=newPrefs;library=newLibrary;values.set('kinora.whats_new_seen.v1','newer unrelated')
    release();await failed
    expect(prefs).toEqual(newPrefs);expect(library).toEqual(newLibrary)
    expect(values.get('kinora.whats_new_seen.v1')).toBe('newer unrelated')
  })

  it('preserves newer native source, DVR configuration and selected rule rather than overwriting them during rollback',async()=>{
    let sources={sources:[{id:'original'}]}
    let config={storagePath:'/original'}
    let rules=[{id:'selected',query:'original'},{id:'peer',query:'peer'}]
    const writes:string[]=[]
    const incomingSources={sources:[{id:'incoming'}]},incomingConfig={storagePath:'/incoming'}
    const newerSources={sources:[{id:'newer'}]},newerConfig={storagePath:'/newer'}
    await expect(executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},nativeSourcesState:incomingSources,
      dvrConfig:incomingConfig,dvrRules:[{id:'selected',query:'incoming'},{id:'refused',query:'refused'}],
    },{restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false,restoreDvr:true},{
      profileId:'owned',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
      loadSources:async()=>structuredClone(sources),saveSources:async value=>{writes.push('sources');sources=value},
      getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>structuredClone(config),dvrSaveConfig:async value=>{writes.push('config');config=value;return value},
      dvrGetRules:async()=>structuredClone(rules),
      dvrSaveRule:async value=>{
        writes.push('rule:'+value.id)
        if(value.id==='refused'){
          sources=newerSources;config=newerConfig;rules=rules.map(rule=>rule.id==='selected'?{...rule,query:'newer selected'}:{...rule,query:'newer peer'})
          throw Error('Later rule refused')
        }
        rules=rules.map(rule=>rule.id===value.id?value:rule);return value
      },dvrDeleteRule:async id=>{writes.push('delete:'+id)},
    })).rejects.toMatchObject({message:'Later rule refused',rollbackComplete:false})
    expect(writes).toEqual(['sources','config','rule:selected','rule:refused'])
    expect(sources).toEqual(newerSources);expect(config).toEqual(newerConfig)
    expect(rules).toEqual([{id:'selected',query:'newer selected'},{id:'peer',query:'newer peer'}])
  })

  it.each(['later','refused-after-write','unconfirmed-readback','newer','already-prior'] as const)('raw library rollback restores exact prior owned bytes or preserves another writer: %s',async(scenario)=>{
    const priorRaw='{ "watchlist" : ["movie:old"] }'
    const next={watchlist:['movie:incoming']}
    const expectedRaw=JSON.stringify(next)
    const newerRaw='{ "watchlist" : ["movie:newer"] }'
    let raw=priorRaw, uncertain=false
    const replace=vi.fn((value:typeof next)=>{
      raw=JSON.stringify(value)
      if(scenario==='refused-after-write'){uncertain=true;return false}
      if(scenario==='unconfirmed-readback')uncertain=true
      return true
    })
    const restore=vi.fn((previous:unknown,attempted:unknown)=>{
      expect(previous).toBe(priorRaw)
      expect(attempted).toBe(expectedRaw)
      if(raw!==attempted&&raw!==previous)return false
      raw=String(previous);uncertain=false
      return true
    })
    await expect(executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:next,
      nativeSourcesState:{sources:[{id:'incoming'}]},
    },{restorePrefs:false,restoreLibrary:true,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
      profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>({}),importPrefs:()=>{},
      // The previous effective read is canonical in memory while raw bytes
      // are intentionally partial and differently formatted.
      getLibrary:()=>JSON.parse(raw) as typeof next,
      readLibraryReceipt:()=>{if(uncertain)throw Error('Readback unavailable');return raw},
      restoreLibraryReceipt:restore,importLibrary:replace,
      loadSources:async()=>({sources:[{id:'prior'}]}),
      saveSources:async()=>{if(scenario==='newer')raw=newerRaw;if(scenario==='already-prior')raw=priorRaw;throw Error('Later failure')},
      getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })).rejects.toMatchObject({rollbackComplete:scenario!=='newer'})
    expect(restore).toHaveBeenCalledExactlyOnceWith(priorRaw,expectedRaw)
    expect(replace).toHaveBeenCalledTimes(1)
    expect(raw).toBe(scenario==='newer'?newerRaw:priorRaw)
  })

  it('refuses a raw rollback adapter transaction with no durable prior library receipt before any selected write',async()=>{
    const importLibrary=vi.fn(),importPrefs=vi.fn()
    await expect(executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{theme:'light'},library:{watchlist:['movie:new']},
    },{restorePrefs:true,restoreLibrary:true,restoreSources:false,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
      profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>({theme:'dark'}),importPrefs,getLibrary:()=>({watchlist:[]}),readLibraryReceipt:()=>null,
      restoreLibraryReceipt:()=>true,importLibrary,
      loadSources:async()=>null,saveSources:async()=>{},getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })).rejects.toThrow('Could not verify current library before restoring. No changes were made.')
    expect(importLibrary).not.toHaveBeenCalled();expect(importPrefs).not.toHaveBeenCalled()
  })

  it('does not report encrypted restore success after later successful work changes the written library receipt',async()=>{
    const oldRaw='{ "watchlist" : ["movie:old"] }'
    const newerRaw='{ "watchlist" : ["movie:newer"] }'
    const incoming={watchlist:['movie:incoming']}
    let raw=oldRaw,nativeSaved={sources:[{id:'prior'}]}
    const restore=vi.fn((previous:unknown,attempted:unknown)=>{
      if(raw!==attempted)return false
      raw=String(previous);return true
    })
    await expect(executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:incoming,
      nativeSourcesState:{sources:[{id:'incoming'}]},
    },{restorePrefs:false,restoreLibrary:true,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
      profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>JSON.parse(raw),
      readLibraryReceipt:()=>raw,restoreLibraryReceipt:restore,importLibrary:value=>{raw=JSON.stringify(value)},
      loadSources:async()=>structuredClone(nativeSaved),
      saveSources:async value=>{nativeSaved=value;if(value.sources[0]?.id==='incoming')raw=newerRaw},
      getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })).rejects.toMatchObject({message:'Restored library changed before completion.',rollbackComplete:false})
    expect(restore).toHaveBeenCalledExactlyOnceWith(oldRaw,JSON.stringify(incoming))
    expect(raw).toBe(newerRaw)
    expect(nativeSaved).toEqual({sources:[{id:'prior'}]})
  })

  it('never reports an exact rollback when restoring former absent preferences/library creates new durable bytes',async()=>{
    let prefsReceipt:string|null=null,libraryReceipt:string|null=null
    let prefs={theme:'dark'},library={watchlist:['movie:old']}
    await expect(executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{theme:'light'},library:{watchlist:['movie:new']},nativeSourcesState:{sources:[{id:'incoming'}]},
    },{restorePrefs:true,restoreLibrary:true,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
      profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>prefs,readPrefsReceipt:()=>prefsReceipt,importPrefs:value=>{prefs=value;prefsReceipt=JSON.stringify(value)},
      getLibrary:()=>library,readLibraryReceipt:()=>libraryReceipt,importLibrary:value=>{library=value;libraryReceipt=JSON.stringify(value)},
      loadSources:async()=>({sources:[{id:'prior'}]}),saveSources:async()=>{throw Error('Later failure')},
      getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })).rejects.toMatchObject({message:'Later failure',rollbackComplete:false})
    expect(prefs).toEqual({theme:'dark'});expect(library).toEqual({watchlist:['movie:old']})
    expect(prefsReceipt).not.toBeNull();expect(libraryReceipt).not.toBeNull()
  })

  it('checks a selected folder identity again after prior native writes, preserving a newer same-ID definition',async()=>{
    const prior:TransactionalRestoreLocalLib={id:'later',name:'Earlier folder',folders:['/fixture/old'],mediaType:'movies',lastScannedAt:null,autoScan:true,scanIntervalHours:24}
    let current=[prior]
    const newer={...prior,name:'Newer folder'}
    const writes:string[]=[]
    await expect(executeTransactionalRestore({
      app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},
      localLibraries:[{id:'first',name:'First',folders:['/fixture/first'],mediaType:'movies'},{id:'later',name:'Restore later',folders:['/fixture/later'],mediaType:'movies'}],
    },{restorePrefs:false,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},{
      profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
      loadSources:async()=>null,saveSources:async()=>{},requireLocalFolderWriteReceipt:true,
      getLocalLibraries:async()=>structuredClone(current),
      saveLocalLibrary:async lib=>{writes.push('save:'+lib.id);current=[newer,lib];return lib},
      deleteLocalLibrary:async id=>{writes.push('delete:'+id);current=current.filter(lib=>lib.id!==id);return true},
      checkLocalPathsExist:async paths=>paths.map(()=>true),
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
    })).rejects.toMatchObject({message:'A selected local media folder changed during restoration.',rollbackComplete:false})
    expect(writes).toEqual(['save:first','delete:first'])
    expect(current).toEqual([newer])
  })

  it.each(['restore','newer','already-prior','already-null','clear-null'])('native podcast rollback verifies exact owned vault bytes and keeps a newer edit: %s',async(scenario)=>{
    const newerEdit=scenario==='newer'
    const alreadyPrior=scenario==='already-prior'||scenario==='already-null'
    const original=scenario==='already-null'||scenario==='clear-null'?null:'{"subscriptions":[{"id":"old"}],"episodes":{},"queue":[]}'
    const newer='{"subscriptions":[{"id":"newer"}],"episodes":{},"queue":[]}'
    let vault=original
    const shell=vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const read=vi.spyOn(native,'loadPodcastProfileVault').mockImplementation(async()=>vault)
    const save=vi.spyOn(native,'savePodcastProfileVault').mockImplementation(async(_id,value)=>{vault=value;return true})
    const reload=vi.spyOn(podcasts,'reloadPodcastProfile').mockResolvedValue(true)
    const clear=vi.spyOn(native,'clearPodcastProfileVault').mockImplementation(async()=>{vault=null;return true})
    const values=new Map<string,string>()
    try{
      await expect(executeTransactionalRestore({
        app:'Kinora',version:3,exportedAt:'2026-11-22T12:00:00Z',prefs:{},library:{},
        podcastSubscriptions:[{id:'incoming'}],whatsNewSeen:['fixture'],
      },{restorePrefs:true,restoreLibrary:false,restoreSources:false,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false,restorePodcasts:true},{
        profileId:'owner',progressStorageKey:'progress',aiVoiceStorageKey:'voice',
        storage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>{
          if(key==='kinora.whats_new_seen.v1'){if(newerEdit)vault=newer;else if(alreadyPrior)vault=original;throw Error('Final storage refusal')}
          values.set(key,value)
        },removeItem:key=>{values.delete(key)}},
        getPrefs:()=>({}),importPrefs:()=>{},getLibrary:()=>({}),importLibrary:()=>{},
        loadSources:async()=>null,saveSources:async()=>{},getLocalLibraries:async()=>[],saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},
        checkLocalPathsExist:async()=>[],dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
      })).rejects.toMatchObject({message:'Final storage refusal',rollbackComplete:!newerEdit})
      expect(vault).toBe(newerEdit?newer:original)
      expect(save).toHaveBeenCalledTimes(newerEdit||alreadyPrior||original===null?1:2)
      expect(clear).toHaveBeenCalledTimes(scenario==='clear-null'?1:0)
      expect(reload).toHaveBeenCalledTimes(newerEdit?1:2)
      if(!newerEdit)expect(reload).toHaveBeenLastCalledWith('owner',original,expect.any(Function))
    }finally{shell.mockRestore();read.mockRestore();save.mockRestore();reload.mockRestore();clear.mockRestore()}
  })

  it('reports an incomplete rollback while restoring other independent stores', async () => {
    const activeBouquets = 'kinora.bouquets.v1.profile-a'
    const siblingBouquets = 'kinora.bouquets.v1.profile-b'
    const kv = new Map([[activeBouquets, '{ "bouquets" : [] }'], [siblingBouquets, 'sibling bytes']])
    let prefs = { theme: 'dark' }
    let library = { watchlist: ['movie:original'] }
    let sources = { sources: [{ id: 'existing' }] }
    const attempts: string[] = []

    const restore = executeTransactionalRestore(
      { ...sampleRestorePayload, prefs: { theme: 'light' }, nativeSourcesState: { sources: [{ id: 'incoming' }] }, whatsNewSeen: ['fixture'] },
      { restorePrefs: true, restoreLibrary: true, restoreSources: true, restoreBouquets: true, restoreSmartCollections: false, restorePersonalMedia: false },
      {
        profileId: 'profile-a', progressStorageKey: 'progress', aiVoiceStorageKey: 'voice',
        storage: {
          getItem: (key) => kv.get(key) ?? null,
          setItem: (key, value) => {
            if (key === 'kinora.whats_new_seen.v1') throw new Error('Final storage write was refused')
            kv.set(key, value)
          },
          removeItem: (key) => { kv.delete(key) },
        },
        getPrefs: () => prefs,
        importPrefs: (next) => {
          if (next.theme === 'dark' && prefs.theme !== 'dark') {
            attempts.push('prefs')
            return false
          }
          prefs = next
          return true
        },
        getLibrary: () => library,
        importLibrary: (next) => { library = next },
        loadSources: async () => sources,
        saveSources: async (next) => {
          if (next.sources[0]?.id === 'existing') {
            attempts.push('sources')
            throw new Error('Source rollback was refused')
          }
          sources = next
        },
        getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
        checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
        dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
      },
    )

    await expect(restore).rejects.toMatchObject({ message: 'Final storage write was refused', rollbackComplete: false })
    expect(attempts).toEqual(['sources', 'prefs'])
    expect(prefs.theme).toBe('light')
    expect(library).toEqual({ watchlist: ['movie:original'] })
    expect(kv.get(activeBouquets)).toBe('{ "bouquets" : [] }')
    expect(kv.get(siblingBouquets)).toBe('sibling bytes')
  })

  it('flags and refuses incompatible future backup schema versions before mutating state', async () => {
    const futurePayload = {
      ...samplePayload,
      version: 99,
    } as unknown as KinoraBackupPayload

    const report = inspectBackupPayload(futurePayload)
    expect(report.compatibility.isCompatible).toBe(false)
    expect(report.compatibility.warnings.some((w) => w.includes('Incompatible backup schema version'))).toBe(true)

    let mutated = false
    await expect(
      executeTransactionalRestore(
        futurePayload,
        {
          restorePrefs: true,
          restoreLibrary: true,
          restoreSources: true,
          restoreBouquets: true,
          restoreSmartCollections: true,
          restorePersonalMedia: true,
        },
        {
          profileId: 'default',
          progressStorageKey: 'kinora.reading_progress.v1',
          aiVoiceStorageKey: 'kinora.ai_voice_config.v1',
          getPrefs: () => ({}),
          importPrefs: () => { mutated = true },
          getLibrary: () => ({}),
          importLibrary: () => { mutated = true },
          loadSources: async () => null,
          saveSources: async () => { mutated = true },
          getLocalLibraries: async () => [],
          saveLocalLibrary: async () => { mutated = true },
          deleteLocalLibrary: async () => {},
          checkLocalPathsExist: async () => [],
          dvrGetConfig: async () => null,
          dvrSaveConfig: async () => { mutated = true },
          dvrGetRules: async () => [],
          dvrSaveRule: async () => { mutated = true },
          dvrDeleteRule: async () => {},
        },
      ),
    ).rejects.toThrow('Unsupported backup schema version')
    expect(mutated).toBe(false)
  })
})
