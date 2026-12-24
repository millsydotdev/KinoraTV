// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SUBTITLE_APPEARANCE, readSubtitleAppearance, subtitleAppearanceKey, writeSubtitleAppearance } from './subtitleAppearance'
const own='default',peer='profile-peer',key=subtitleAppearanceKey(own)
const yellow={color:'#fde047',backgroundOpacity:0.5}
describe('single exact subtitle appearance receipt',()=>{
  beforeEach(()=>localStorage.clear())
  it('does not assign unowned legacy appearance to any profile, writes one explicit canonical pair, leaves legacy and peers untouched',()=>{
    localStorage.setItem('kinora.sub_color.v1','#67e8f9')
    localStorage.setItem('kinora.sub_bg_opacity.v1','0.4')
    expect(readSubtitleAppearance(localStorage,peer)).toMatchObject({status:'ready',value:DEFAULT_SUBTITLE_APPEARANCE,legacyPresent:true})
    const before=readSubtitleAppearance(localStorage,own)
    expect(before).toMatchObject({status:'ready',value:DEFAULT_SUBTITLE_APPEARANCE,legacyPresent:true})
    const writes=vi.spyOn(localStorage,'setItem')
    try {
      const next=writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)
      expect(next).toMatchObject({status:'ready',value:yellow})
      expect(writes.mock.calls).toEqual([[key,JSON.stringify({version:2,...yellow})]])
      expect(localStorage.getItem('kinora.sub_color.v1')).toBe('#67e8f9')
      expect(localStorage.getItem('kinora.sub_bg_opacity.v1')).toBe('0.4')
      expect(localStorage.getItem(subtitleAppearanceKey(peer))).toBeNull()
    }finally{writes.mockRestore()}
  })
  it('refuses corrupt canonical, invalid owner, stale and no-op writes without overwriting bytes',()=>{
    for(const broken of ['','null','{}',JSON.stringify({version:2,color:'#abcde',backgroundOpacity:1}),JSON.stringify({version:2,color:'#fff',backgroundOpacity:2})]){
      localStorage.setItem(key,broken)
      const before=readSubtitleAppearance(localStorage,own)
      expect(before).toEqual({status:'unavailable'})
      expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)).toEqual({status:'unavailable'})
      expect(localStorage.getItem(key)).toBe(broken)
    }
    localStorage.removeItem(key);localStorage.setItem('kinora.sub_bg_opacity.v1','')
    expect(readSubtitleAppearance(localStorage,own)).toMatchObject({status:'ready',value:DEFAULT_SUBTITLE_APPEARANCE,legacyPresent:true})
    expect(readSubtitleAppearance(localStorage,'bad/owner')).toEqual({status:'unavailable'})
    localStorage.removeItem('kinora.sub_bg_opacity.v1')
    const before=readSubtitleAppearance(localStorage,own)
    expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>false)).toEqual({status:'unavailable'})
    const newer=JSON.stringify({version:2,color:'#86efac',backgroundOpacity:0.75,future:{keep:true}})
    localStorage.setItem(key,newer)
    expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)).toEqual({status:'unavailable'})
    expect(localStorage.getItem(key)).toBe(newer)
    const confirmed=readSubtitleAppearance(localStorage,own)
    const denied=vi.spyOn(localStorage,'setItem').mockImplementation(()=>{throw Error('Storage refused')})
    try {
      expect(writeSubtitleAppearance(localStorage,own,confirmed,{color:'#86efac',backgroundOpacity:0.75},()=>true)).toEqual(confirmed)
      expect(denied).not.toHaveBeenCalled()
      expect(writeSubtitleAppearance(localStorage,own,confirmed,yellow,()=>true)).toEqual({status:'unavailable'})
      expect(localStorage.getItem(key)).toBe(newer)
    }finally{denied.mockRestore()}
  })
  it('rolls back only an exact own attempted value on throw-after-write and keeps a newer receipt',()=>{
    const ownRaw=JSON.stringify({version:2,color:'#fff',backgroundOpacity:0.75})
    localStorage.setItem(key,ownRaw)
    const before=readSubtitleAppearance(localStorage,own)
    const original=localStorage.setItem.bind(localStorage)
    const thrown=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{original(k,v);if(k===key&&v!==ownRaw)throw Error('Throw after write')})
    try {
      expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)).toEqual({status:'unavailable'})
      expect(localStorage.getItem(key)).toBe(ownRaw)
    }finally{thrown.mockRestore()}
    const newer=JSON.stringify({version:2,color:'#86efac',backgroundOpacity:0.4})
    const concurrent=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{original(k,v);if(k===key){original(k,newer);throw Error('Another writer completed')}})
    try{
      expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)).toEqual({status:'unavailable'})
      expect(localStorage.getItem(key)).toBe(newer)
    }finally{concurrent.mockRestore()}
    localStorage.removeItem(key)
    const empty=readSubtitleAppearance(localStorage,own)
    const first=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{original(k,v);if(k===key)throw Error('Throw after initial write')})
    try{expect(writeSubtitleAppearance(localStorage,own,empty,yellow,()=>true)).toEqual({status:'unavailable'});expect(localStorage.getItem(key)).toBeNull()}
    finally{first.mockRestore()}
  })
  it('allows explicit selection of neutral defaults as a new profile receipt without adopting legacy',()=>{
    localStorage.setItem('kinora.sub_color.v1','#67e8f9')
    localStorage.setItem('kinora.sub_bg_opacity.v1','0.4')
    const before=readSubtitleAppearance(localStorage,own)
    expect(writeSubtitleAppearance(localStorage,own,before,DEFAULT_SUBTITLE_APPEARANCE,()=>true)).toMatchObject({status:'ready',legacyPresent:false})
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({version:2,...DEFAULT_SUBTITLE_APPEARANCE})
    expect(localStorage.getItem('kinora.sub_color.v1')).toBe('#67e8f9')
    expect(localStorage.getItem('kinora.sub_bg_opacity.v1')).toBe('0.4')
  })
  it('does not confirm a storage no-op or denied readback and can reread a successfully written receipt later',()=>{
    const before=readSubtitleAppearance(localStorage,own)
    const noop=vi.spyOn(localStorage,'setItem').mockImplementation(()=>{})
    try{expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)).toEqual({status:'unavailable'})}finally{noop.mockRestore()}
    const get=localStorage.getItem.bind(localStorage),set=localStorage.setItem.bind(localStorage)
    let denied=false
    const read=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{if(k===key&&denied)throw Error('Readback refused');return get(k)})
    const write=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{set(k,v);if(k===key)denied=true})
    try{expect(writeSubtitleAppearance(localStorage,own,before,yellow,()=>true)).toEqual({status:'unavailable'})}finally{read.mockRestore();write.mockRestore()}
    expect(readSubtitleAppearance(localStorage,own)).toMatchObject({status:'ready',value:yellow})
  })
})
