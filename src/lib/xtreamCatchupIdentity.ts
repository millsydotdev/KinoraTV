// Persistent logical identity and transient transport capability must never share a key.
import type { Library } from '../data/types'
import { validXtreamPublication } from './xtreamPlaybackRef'

export type CatchupOwnerProof={accountSha256:string;channelSha256:string}
export type CatchupLogical={sourceId:string;streamId:string;startTimestamp:number;durationMins:number}
export type CatchupSelection=CatchupLogical&({kind:'legacy';publication?:string}|{kind:'owned';owner:CatchupOwnerProof})
export type CatchupOwnerReceipt=CatchupLogical&{publication:string;owner:CatchupOwnerProof}
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
export const validCatchupOwner=(v:unknown):v is CatchupOwnerProof=>Boolean(v&&typeof v==='object'&&
  Object.keys(v).length===2&&'accountSha256'in v&&hash(v.accountSha256)&&'channelSha256'in v&&hash(v.channelSha256))
const source=(s:unknown):s is string=>typeof s==='string'&&/^xt-[a-z0-9-]{1,45}$/.test(s)
const item=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s)
const number=(s:string,min:number,max:number)=>/^[1-9]\d*$/.test(s)&&Number.isSafeInteger(+s)&&+s>=min&&+s<=max?+s:null
export function parseCatchupIdentity(ref:string):CatchupSelection|null{
  const [prefix,version,sourceId,streamId,start,duration,a,b,...tail]=ref.split(':')
  if(prefix!=='catchup'||!source(sourceId)||!item(streamId)||!start||!duration||tail.length)return null
  const startTimestamp=number(start,1,Number.MAX_SAFE_INTEGER-86400),durationMins=number(duration,1,1440)
  if(startTimestamp===null||durationMins===null)return null
  const logical={sourceId,streamId,startTimestamp,durationMins}
  if(version==='xt'&&b===undefined&&(a===undefined||validXtreamPublication(a)))return {...logical,kind:'legacy',publication:a}
  if(version==='xt2'&&hash(a)&&hash(b))return {...logical,kind:'owned',owner:{accountSha256:a,channelSha256:b}}
  return null
}
export function stableCatchupRef(r:CatchupLogical&{owner:CatchupOwnerProof}):string{
  return `catchup:xt2:${r.sourceId}:${r.streamId}:${r.startTimestamp}:${r.durationMins}:${r.owner.accountSha256}:${r.owner.channelSha256}`
}
export function ownedCatchupTransport(r:CatchupOwnerReceipt):string{
  return `catchup://${r.sourceId}/${r.streamId}/${r.startTimestamp}/${r.durationMins}?publication=${r.publication}&accountSha256=${r.owner.accountSha256}&channelSha256=${r.owner.channelSha256}`
}
export function parseOwnedCatchupTransport(url:string):CatchupOwnerReceipt|null{
  const match=/^catchup:\/\/([^/]+)\/([^/]+)\/(\d+)\/(\d+)\?publication=([0-9a-f]{32})&accountSha256=([0-9a-f]{64})&channelSha256=([0-9a-f]{64})$/.exec(url)
  if(!match)return null
  const [,s,i,t,d,publication,a,b]=match
  const selection=parseCatchupIdentity(`catchup:xt2:${s}:${i}:${t}:${d}:${a}:${b}`)
  if(!selection||selection.kind!=='owned'||!validXtreamPublication(publication))return null
  const {kind:_,...logical}=selection
  const receipt={...logical,publication}
  return ownedCatchupTransport(receipt)===url?receipt:null
}
export function exactCatchupReceipt(raw:unknown,selection:CatchupSelection):CatchupOwnerReceipt|null{
  if(!raw||typeof raw!=='object')return null
  const r=raw as Record<string,unknown>
  if(Object.keys(r).length!==6||r.sourceId!==selection.sourceId||r.streamId!==selection.streamId||
    r.startTimestamp!==selection.startTimestamp||r.durationMins!==selection.durationMins||
    !validXtreamPublication(r.publication)||!validCatchupOwner(r.owner))return null
  if(selection.kind==='legacy'&&r.publication!==selection.publication)return null
  if(selection.kind==='owned'&&(r.owner.accountSha256!==selection.owner.accountSha256||r.owner.channelSha256!==selection.owner.channelSha256))return null
  return {sourceId:selection.sourceId,streamId:selection.streamId,startTimestamp:selection.startTimestamp,
    durationMins:selection.durationMins,publication:r.publication,owner:r.owner}
}
/** Pure transaction proposal, only called with a native current-publication receipt.
 * Collision is deliberately NOT merged; the exact historic record remains.
 */
export function migrateCurrentCatchupIdentity(library:Library,previous:string,receipt:CatchupOwnerReceipt):{value:Library;status:'unchanged'|'migrated'|'collision'|'refused'}{
  const old=parseCatchupIdentity(previous)
  if(!old||old.kind!=='legacy'||!old.publication||!exactCatchupReceipt(receipt,old))return {value:library,status:'refused'}
  const next=stableCatchupRef(receipt)
  const has=(id:string)=>Object.prototype.hasOwnProperty.call(library.progress,id)||library.history.some(x=>x.ref===id)||
    library.favourites.includes(id)||library.watchlist.includes(id)||library.watched.includes(id)||library.collections.some(x=>x.items.includes(id))
  if(!has(previous))return {value:library,status:'unchanged'}
  if(has(next))return {value:library,status:'collision'}
  const rewrite=(id:string)=>id===previous?next:id
  return {status:'migrated',value:{...library,progress:Object.fromEntries(Object.entries(library.progress).map(([key,val])=>[rewrite(key),val])),
    history:library.history.map(h=>({...h,ref:rewrite(h.ref)})),favourites:library.favourites.map(rewrite),
    watched:library.watched.map(rewrite),watchlist:library.watchlist.map(rewrite),
    collections:library.collections.map(c=>({...c,items:c.items.map(rewrite)}))}}
}
