import { describe, expect, it } from 'vitest'
import type { SavedState } from '../lib/native'
import { sameSourceDocument, sourceAddPreimage } from './sourceAddReceipt'

const source=(id:string)=>({id,name:id,origin:'file' as const,url:null,label:'Authored file',addedAt:1,lastSuccess:1,skipped:0,duplicates:0,channels:[]})
const original:SavedState={sources:[source('pl-a'),source('pl-b')],guides:[{id:'gd-a',name:'Authored guide',origin:'file',url:null,label:'Authored XML',addedAt:1,lastSuccess:1,playlists:['pl-a']}],mappings:[]}

describe('exact source Add receipt',()=>{
  it('accepts only exact previously observed state or the documented startup guide coverage union',()=>{
    const view={...original,guides:original.guides.map(guide=>({...guide,playlists:['pl-a','pl-b']})),xtreamSources:[]}
    expect(sourceAddPreimage(view,original)).toEqual({...original,xtreamSources:[]})
    expect(sourceAddPreimage(original,original)).toEqual({...original,xtreamSources:[]})
    expect(sameSourceDocument(original,{...original,xtreamSources:[]})).toBe(true)
    expect(sameSourceDocument(view,original)).toBe(false) // a failed-write reread must be exact, not normalized
    expect(sourceAddPreimage({...view,sources:[source('pl-a')]},original)).toBeNull()
    expect(sourceAddPreimage({...view,sources:[{...source('pl-a'),name:'Changed'},source('pl-b')]},original)).toBeNull()
    expect(sourceAddPreimage({...view,guides:[{...view.guides[0]!,name:'Changed'}]},original)).toBeNull()
    expect(sourceAddPreimage({...view,guides:[{...view.guides[0]!,playlists:['pl-b']}]},original)).toBeNull()
    expect(sourceAddPreimage({...view,mappings:[{channel:'pl-a~one',guide:'gd-a',xmltvId:'One'}]},original)).toBeNull()
  })
})
