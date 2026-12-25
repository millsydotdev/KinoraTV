// @vitest-environment happy-dom
import { beforeEach,afterEach,describe,expect,it } from 'vitest'
import { DEFAULT_OPDS_CATALOGS,OPDS_CATALOGS_STORAGE_KEY as KEY,OPDS_CATALOG_RECOVERY_KEY as RECOVERY,
  readOpdsCatalogReceipt,getOpdsCatalogs,saveOpdsCatalog,markOpdsCatalogValidated,removeOpdsCatalog,recoverOpdsCatalogDefaults } from './opdsCatalogs'
const one={id:'opds-one',name:'Owned catalogue',url:'https://books.example.test/catalog'}
const two={id:'opds-two',name:'Independent catalogue',url:'https://books.example.test/other'}
describe('checked device-global OPDS catalogue source index',()=>{
  beforeEach(()=>localStorage.clear())
  afterEach(()=>localStorage.clear())
  it('defaults only a pristine absent key; never replaces explicit valid empty or invalid bytes',()=>{
    expect(getOpdsCatalogs()).toEqual(DEFAULT_OPDS_CATALOGS)
    localStorage.setItem(KEY,'[]')
    expect(readOpdsCatalogReceipt()).toEqual({status:'ready',raw:'[]',catalogues:[]})
    expect(getOpdsCatalogs()).toEqual([])
    for(const raw of ['{broken','null','{}','[null]',JSON.stringify([one,{...two,url:one.url+'#fragment'}]),JSON.stringify([one,{...two,id:one.id}]),JSON.stringify([{...one,authToken:'authored-secret'}])]){
      localStorage.setItem(KEY,raw)
      expect(readOpdsCatalogReceipt()).toEqual({status:'corrupt',raw})
      expect(getOpdsCatalogs()).toEqual([])
      expect(saveOpdsCatalog(two)).toBe(false)
      expect(markOpdsCatalogValidated(one.id)).toBe(false)
      expect(removeOpdsCatalog(one.id)).toBe(false)
      expect(localStorage.getItem(KEY)).toBe(raw)
    }
  })
  it('refuses duplicate ID or URL and stale snapshots while preserving exact independent owner',()=>{
    const initial=readOpdsCatalogReceipt()
    expect(saveOpdsCatalog(one,initial)).toBe(true)
    const raw=localStorage.getItem(KEY)
    expect(saveOpdsCatalog({...one,url:two.url})).toBe(false)
    expect(saveOpdsCatalog({...two,url:one.url+'#x'})).toBe(false)
    expect(saveOpdsCatalog(two,initial)).toBe(false)
    expect(localStorage.getItem(KEY)).toBe(raw)
    expect(markOpdsCatalogValidated(one.id,1,two.url)).toBe(false)
    expect(removeOpdsCatalog(one.id,two.url)).toBe(false)
    expect(saveOpdsCatalog(two)).toBe(true)
    expect(removeOpdsCatalog(one.id,one.url)).toBe(true)
    expect(getOpdsCatalogs()).toContainEqual(two)
  })
  it('keeps exact corrupt bytes in recovery copy before defaults, refuses stale or different prior recovery copy',()=>{
    const raw='{"unknown":"keep exact original"}'
    localStorage.setItem(KEY,raw)
    const initial=readOpdsCatalogReceipt()
    localStorage.setItem(KEY,'{"changed":1}')
    expect(recoverOpdsCatalogDefaults(initial)).toBe('stale')
    expect(localStorage.getItem(RECOVERY)).toBeNull()
    localStorage.setItem(KEY,raw);localStorage.setItem(RECOVERY,'different preserved record')
    expect(recoverOpdsCatalogDefaults(initial)).toBe('unconfirmed')
    expect(localStorage.getItem(KEY)).toBe(raw)
    expect(localStorage.getItem(RECOVERY)).toBe('different preserved record')
    localStorage.removeItem(RECOVERY)
    expect(recoverOpdsCatalogDefaults(initial)).toBe('saved')
    expect(localStorage.getItem(RECOVERY)).toBe(raw)
    expect(getOpdsCatalogs()).toEqual(DEFAULT_OPDS_CATALOGS)
    localStorage.removeItem(KEY)
    expect(readOpdsCatalogReceipt()).toEqual({status:'unavailable'})
    expect(getOpdsCatalogs()).toEqual([])
  })
  it('never replaces source bytes when recovery copy cannot be confirmed',()=>{
    const raw='{"retained":true}',map=new Map<string,string>([[KEY,raw]])
    const storage={getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>{if(key===KEY)map.set(key,value)}}
    const receipt=readOpdsCatalogReceipt(storage)
    expect(recoverOpdsCatalogDefaults(receipt,storage)).toBe('unconfirmed')
    expect(map.get(KEY)).toBe(raw)
    expect(map.has(RECOVERY)).toBe(false)
  })
})
