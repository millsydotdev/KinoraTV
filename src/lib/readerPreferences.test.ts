// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_READER_PREFERENCES, readReaderPreferences, writeReaderPreferences } from './readerPreferences'

describe('reader preferences', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('keeps checked owned settings separate by profile', () => {
    const before = readReaderPreferences(localStorage, 'profile-a')
    expect(writeReaderPreferences(localStorage,'profile-a',before,{...DEFAULT_READER_PREFERENCES,theme:'sepia',fontSize:24},()=>true)).toMatchObject({status:'ready',value:{theme:'sepia',fontSize:24}})
    expect(readReaderPreferences(localStorage,'profile-b')).toMatchObject({status:'ready',raw:null,value:DEFAULT_READER_PREFERENCES})
  })

  it('reads legacy only for the default owner and retains the legacy bytes on explicit checked save', () => {
    const legacy={...DEFAULT_READER_PREFERENCES,theme:'light' as const,fontFamily:'sans' as const}
    const raw=JSON.stringify(legacy)
    localStorage.setItem('kinora.reader_prefs.v1',raw)
    expect(readReaderPreferences(localStorage,'profile-a')).toMatchObject({status:'ready',raw:null,value:DEFAULT_READER_PREFERENCES})
    const before=readReaderPreferences(localStorage,'default')
    expect(before).toMatchObject({status:'ready',raw:null,legacyRaw:raw,value:legacy})
    expect(localStorage.getItem('kinora.reader_prefs.v1.default')).toBeNull()
    expect(writeReaderPreferences(localStorage,'default',before,legacy,()=>true)).toMatchObject({status:'ready',raw,value:legacy})
    expect(localStorage.getItem('kinora.reader_prefs.v1.default')).toBe(raw)
    expect(localStorage.getItem('kinora.reader_prefs.v1')).toBe(raw)
  })

  it('keeps exact potentially committed and successor bytes after an uncertain write, without rollback or cleanup', () => {
    const key='kinora.reader_prefs.v1.default', legacy='{"theme":"sepia"}'
    localStorage.setItem('kinora.reader_prefs.v1',legacy)
    const before=readReaderPreferences(localStorage,'default')
    const next={...DEFAULT_READER_PREFERENCES,theme:'light' as const}
    const original=localStorage.setItem.bind(localStorage)
    const remove=vi.spyOn(localStorage,'removeItem')
    const set=vi.spyOn(localStorage,'setItem').mockImplementation((name,value)=>{original(name,value);throw Error('uncertain post-write outcome')})
    expect(writeReaderPreferences(localStorage,'default',before,next,()=>true)).toEqual({status:'unavailable'})
    expect(set).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject(next)
    expect(localStorage.getItem('kinora.reader_prefs.v1')).toBe(legacy)
    set.mockRestore()
    const successor='{"theme":"black","fontSize":26}'
    original(key,successor)
    expect(writeReaderPreferences(localStorage,'default',before,next,()=>true)).toEqual({status:'unavailable'})
    expect(localStorage.getItem(key)).toBe(successor)
    expect(remove).not.toHaveBeenCalled()
  })

  it('never migrates or replaces a corrupt scoped record with defaults', () => {
    const key = 'kinora.reader_prefs.v1.default'
    const legacy = '{"theme":"sepia"}'
    localStorage.setItem('kinora.reader_prefs.v1', legacy)
    localStorage.setItem(key, '{broken')
    expect(readReaderPreferences(localStorage, 'default')).toEqual({ status: 'unavailable' })
    expect(writeReaderPreferences(localStorage,'default',readReaderPreferences(localStorage,'default'),{...DEFAULT_READER_PREFERENCES,theme:'light'},()=>true)).toEqual({status:'unavailable'})
    expect(localStorage.getItem(key)).toBe('{broken')
    expect(localStorage.getItem('kinora.reader_prefs.v1')).toBe(legacy)
  })

  it('requires confirmed exact write bytes and refuses a stale predecessor', () => {
    const key = 'kinora.reader_prefs.v1.profile-a'
    const next = {...DEFAULT_READER_PREFERENCES, theme:'light' as const}
    const before = readReaderPreferences(localStorage, 'profile-a')
    const noop = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {})
    expect(writeReaderPreferences(localStorage,'profile-a',before,next,()=>true)).toEqual({status:'unavailable'})
    expect(localStorage.getItem(key)).toBeNull()
    noop.mockRestore()
    const replacement = '{"theme":"sepia","fontSize":23,"futureHint":"keep"}'
    localStorage.setItem(key,replacement)
    expect(writeReaderPreferences(localStorage,'profile-a',before,next,()=>true)).toEqual({status:'unavailable'})
    expect(localStorage.getItem(key)).toBe(replacement)
    const fresh = readReaderPreferences(localStorage,'profile-a')
    expect(writeReaderPreferences(localStorage,'profile-a',fresh,next,()=>false)).toEqual({status:'unavailable'})
    expect(localStorage.getItem(key)).toBe(replacement)
    const accepted = writeReaderPreferences(localStorage,'profile-a',fresh,next,()=>true)
    expect(accepted).toMatchObject({status:'ready',value:next})
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({theme:'light',futureHint:'keep'})
  })

})
