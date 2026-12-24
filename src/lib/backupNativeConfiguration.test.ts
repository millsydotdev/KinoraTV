import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readAuthoritativeBackupSources, readBackupNativeConfiguration } from './backupNativeConfiguration'
import * as native from './native'
vi.mock('./native', () => ({
  inNativeShell: vi.fn(), loadSources: vi.fn(), getLocalLibraries: vi.fn(),
  dvrGetBackupConfiguration: vi.fn(),
}))
const empty = {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null} as const
const dvr = {storagePath:'/authored/recordings',maxStorageBytes:1000000,minFreeDiskSpaceBytes:1000,defaultPaddingStartMins:2,defaultPaddingEndMins:5,retentionDays:30,autoDeleteUnprotected:true,timeshiftBufferMins:60}
const mockSources=()=>vi.mocked(native.loadSources)
describe('Authoritative encrypted backup admission', () => {
  beforeEach(()=>{
    vi.resetAllMocks()
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    mockSources().mockResolvedValue({...empty,sources:[],guides:[],mappings:[],xtreamSources:[]})
    vi.mocked(native.getLocalLibraries).mockResolvedValue([])
    vi.mocked(native.dvrGetBackupConfiguration).mockResolvedValue({ config: dvr, rules: [] })
  })
  it('does not export mock native source/folder/DVR data in browser',async()=>{
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    expect(await readBackupNativeConfiguration()).toEqual({})
    expect(native.loadSources).not.toHaveBeenCalled()
    expect(native.getLocalLibraries).not.toHaveBeenCalled()
    expect(native.dvrGetBackupConfiguration).not.toHaveBeenCalled()
  })
  it.each(['recovered','unreadable','newer-version'] as const)('refuses nonauthoritative %s source notice',async(notice)=>{
    mockSources().mockResolvedValue({sources:[],guides:[],mappings:[],notice})
    await expect(readBackupNativeConfiguration()).rejects.toThrow('not confirmed complete')
    await expect(readAuthoritativeBackupSources()).rejects.toThrow('not confirmed complete')
    expect(native.getLocalLibraries).not.toHaveBeenCalled()
  })
  it('refuses a rejected source read without surfacing sensitive errors',async()=>{
    mockSources().mockRejectedValue(Error('authored-do-not-display'))
    await expect(readBackupNativeConfiguration()).rejects.toThrow('Saved sources could not be read')
    expect(native.getLocalLibraries).not.toHaveBeenCalled()
  })
  it('requires a confirmed durable folder list and DVR snapshots',async()=>{
    vi.mocked(native.getLocalLibraries).mockRejectedValueOnce(Error('authored-do-not-display'))
    await expect(readBackupNativeConfiguration()).rejects.toThrow('Local media folders could not be read safely')
    expect(native.getLocalLibraries).toHaveBeenCalledWith({requireReceipt:true,requireDurableReceipt:true})
    vi.mocked(native.dvrGetBackupConfiguration).mockRejectedValueOnce(Error('authored-do-not-display'))
    await expect(readBackupNativeConfiguration()).rejects.toThrow('DVR configuration could not be read safely')
  })
  it('accepts genuinely empty confirmed native stores, not omission or notice',async()=>{
    expect(await readBackupNativeConfiguration()).toEqual({nativeSourcesState:{sources:[],guides:[],mappings:[],xtreamSources:[]},localLibraries:[],dvrRules:[],dvrConfig:dvr,savedSources:[],guideMappings:[]})
  })
  it('rejects duplicate folder IDs rather than accepting ambiguous ownership',async()=>{
    const lib={id:'authored',name:'Authored',mediaType:'movies' as const,folders:['/authored/offline'],lastScannedAt:null,autoScan:false,scanIntervalHours:24}
    vi.mocked(native.getLocalLibraries).mockResolvedValue([lib,lib])
    await expect(readBackupNativeConfiguration()).rejects.toThrow('Local media folders could not be read safely')
  })
})
