/**
 * OPDS Catalogue Store for Kinora.
 *
 * Manages default and custom OPDS catalogue configurations in persistent storage.
 * Strictly adheres to the zero em-dash typography standard.
 */

import type { OpdsCatalogConfig } from '../lib/opds/types'

export const OPDS_CATALOGS_STORAGE_KEY = 'kinora.opds.catalogs.v1'

export const DEFAULT_OPDS_CATALOGS: OpdsCatalogConfig[] = [
  {
    id: 'opds-gutenberg',
    name: 'Project Gutenberg',
    url: 'https://m.gutenberg.org/ebooks.opds/',
    icon: 'book',
    isDefault: true,
  },
  {
    id: 'opds-standard-ebooks',
    name: 'Standard Ebooks',
    url: 'https://standardebooks.org/opds/all',
    icon: 'palette',
    isDefault: true,
  },
]


export const OPDS_CATALOG_RECOVERY_KEY='kinora.opds.catalogs.recovery.v1'
export const OPDS_CATALOG_CHANGED='kinora:opds-catalogues-changed'
const MAX_CATALOGUES=100
const MAX_SOURCE_BYTES=1024*1024
type StorageRead=Pick<Storage,'getItem'>
type StorageWrite=Pick<Storage,'getItem'|'setItem'>
export type OpdsCatalogReceipt={status:'ready';raw:string|null;catalogues:OpdsCatalogConfig[]}|{status:'corrupt';raw:string}|{status:'unavailable'}

export function canonicalOpdsCatalogueAddress(input: string): string | null {
  try{
    if(typeof input!=='string'||input.length>2048)return null
    const url=new URL(input.trim())
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null
    url.hash='';return url.href
  }catch{return null}
}
export function parseOpdsCatalogues(raw:string|null):OpdsCatalogConfig[]|null{
  if(raw===null)return DEFAULT_OPDS_CATALOGS.map(item=>({...item}))
  if(raw.length>MAX_SOURCE_BYTES)return null
  try{
    const parsed:unknown=JSON.parse(raw)
    if(!Array.isArray(parsed)||parsed.length>MAX_CATALOGUES)return null
    const ids=new Set<string>(),urls=new Set<string>(),result:OpdsCatalogConfig[]=[]
    const allowed=new Set(['id','name','url','icon','isDefault','authToken','requiresAuth','lastValidatedAt'])
    for(const value of parsed){
      if(!value||typeof value!=='object'||Object.keys(value).some(key=>!allowed.has(key)))return null
      const item=value as OpdsCatalogConfig
      const url=canonicalOpdsCatalogueAddress(item.url)
      if(typeof item.id!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(item.id)||ids.has(item.id)||!url||urls.has(url)||
        typeof item.name!=='string'||!item.name.trim()||item.name.length>120||item.name.length!==item.name.trim().length||
        (item.icon!==undefined&&(typeof item.icon!=='string'||item.icon.length>120))||
        (item.isDefault!==undefined&&typeof item.isDefault!=='boolean')||
        (item.requiresAuth!==undefined&&item.requiresAuth!==false)||(item.authToken!==undefined&&item.authToken!=='')||
        (item.lastValidatedAt!==undefined&&(!Number.isFinite(item.lastValidatedAt)||item.lastValidatedAt<0)))return null
      const builtin=DEFAULT_OPDS_CATALOGS.find(defaultItem=>defaultItem.id===item.id||canonicalOpdsCatalogueAddress(defaultItem.url)===url)
      if(builtin ? item.isDefault!==true||item.id!==builtin.id||url!==canonicalOpdsCatalogueAddress(builtin.url):item.isDefault===true)return null
      ids.add(item.id);urls.add(url);result.push({...item,url})
    }
    return result
  }catch{return null}
}
export function readOpdsCatalogReceipt(storage?:StorageRead):OpdsCatalogReceipt{
  try{
    const target=storage??localStorage
    const raw=target.getItem(OPDS_CATALOGS_STORAGE_KEY)
    if(raw===null&&target.getItem(OPDS_CATALOG_RECOVERY_KEY)!==null)return {status:'unavailable'}
    const catalogues=parseOpdsCatalogues(raw)
    return catalogues!==null?{status:'ready',raw,catalogues}:raw===null?{status:'unavailable'}:{status:'corrupt',raw}
  }catch{return {status:'unavailable'}}
}
export function getOpdsCatalogs():OpdsCatalogConfig[]{
  const receipt=readOpdsCatalogReceipt()
  return receipt.status==='ready'?receipt.catalogues:[]
}
function announce(){if(typeof window!=='undefined')window.dispatchEvent(new Event(OPDS_CATALOG_CHANGED))}
function replaceCatalogueList(expected:OpdsCatalogReceipt,catalogues:OpdsCatalogConfig[],storage?:StorageWrite):boolean{
  if(expected.status!=='ready')return false
  try{
    const target=storage??localStorage
    const next=JSON.stringify(catalogues)
    if(parseOpdsCatalogues(next)===null||target.getItem(OPDS_CATALOGS_STORAGE_KEY)!==expected.raw)return false
    target.setItem(OPDS_CATALOGS_STORAGE_KEY,next)
    if(target.getItem(OPDS_CATALOGS_STORAGE_KEY)!==next)return false
    announce();return true
  }catch{return false}
}
/** Adds a distinct exact owner. Never silently replaces an ID or canonical URL. */
export function saveOpdsCatalog(catalog: OpdsCatalogConfig,expected:OpdsCatalogReceipt=readOpdsCatalogReceipt()):boolean{
  if(expected.status!=='ready')return false
  const url=canonicalOpdsCatalogueAddress(catalog.url)
  if(!url||expected.catalogues.some(item=>item.id===catalog.id||item.url===url))return false
  return replaceCatalogueList(expected,[...expected.catalogues,{...catalog,url}])
}
export function markOpdsCatalogValidated(catalogId: string, validatedAt = Date.now(), expectedUrl?:string): boolean {
  const receipt=readOpdsCatalogReceipt()
  if(receipt.status!=='ready')return false
  const catalog=receipt.catalogues.find(item=>item.id===catalogId)
  if(!catalog||catalog.isDefault||(expectedUrl!==undefined&&catalog.url!==canonicalOpdsCatalogueAddress(expectedUrl)))return false
  return replaceCatalogueList(receipt,receipt.catalogues.map(item=>item===catalog?{...item,lastValidatedAt:validatedAt}:item))
}
export function removeOpdsCatalog(catalogId: string,expectedUrl?:string):boolean{
  const receipt=readOpdsCatalogReceipt()
  if(receipt.status!=='ready')return false
  const catalog=receipt.catalogues.find(item=>item.id===catalogId)
  if(!catalog||catalog.isDefault||(expectedUrl!==undefined&&catalog.url!==canonicalOpdsCatalogueAddress(expectedUrl)))return false
  return replaceCatalogueList(receipt,receipt.catalogues.filter(item=>item!==catalog))
}
/** Explicit user-approved recovery only. Never erase unreadable bytes or replace a prior recovery copy. */
export function recoverOpdsCatalogDefaults(expected:OpdsCatalogReceipt,storage?:StorageWrite):'saved'|'stale'|'unconfirmed'{
  if(expected.status!=='corrupt')return 'stale'
  try{
    const target=storage??localStorage
    if(target.getItem(OPDS_CATALOGS_STORAGE_KEY)!==expected.raw)return 'stale'
    const prior=target.getItem(OPDS_CATALOG_RECOVERY_KEY)
    if(prior!==null&&prior!==expected.raw)return 'unconfirmed'
    if(prior===null)target.setItem(OPDS_CATALOG_RECOVERY_KEY,expected.raw)
    if(target.getItem(OPDS_CATALOG_RECOVERY_KEY)!==expected.raw)return 'unconfirmed'
    if(target.getItem(OPDS_CATALOGS_STORAGE_KEY)!==expected.raw)return 'stale'
    const next=JSON.stringify(DEFAULT_OPDS_CATALOGS)
    target.setItem(OPDS_CATALOGS_STORAGE_KEY,next)
    if(target.getItem(OPDS_CATALOGS_STORAGE_KEY)!==next)return 'unconfirmed'
    announce();return 'saved'
  }catch{return 'unconfirmed'}
}
