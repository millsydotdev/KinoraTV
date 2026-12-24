import type { XtreamTitle } from '../data/types'
import type { RemoteMediaItem } from './native'

type Kind = 'movie' | 'series'
type Owner = { sourceId: string; itemId: string; kind: Kind }
type WireArt = { artworkKey: string | null; backdropKey: string | null }

function owner(sourceId: unknown, itemId: unknown, kind: unknown): Owner | null {
  if (typeof sourceId !== 'string' || sourceId.length > 128 || sourceId.trim()!==sourceId || !/^xt-[a-z0-9-]+$/.test(sourceId) ||
    typeof itemId !== 'string' || itemId.trim()!==itemId || !/^[A-Za-z0-9_-]{1,128}$/.test(itemId) ||
    (kind !== 'movie' && kind !== 'series')) return null
  return {sourceId,itemId,kind}
}

function ownedKey(raw: unknown, value: Owner, role: 'poster' | 'backdrop'): string | null {
  if (typeof raw !== 'string' || raw.length > 256 || raw.trim()!==raw) return null
  const prefix=`${value.sourceId}:${value.kind}:${value.itemId}:${role}:`
  // No title matching, raw URLs, guessed bare aliases, or cross-role promotion.
  return raw.startsWith(prefix) && /^[0-9a-f]{24}$/.test(raw.slice(prefix.length)) ? raw : null
}

function wireArt(value: Owner | null, artworkKey: unknown, backdropKey: unknown): WireArt {
  return value ? {artworkKey:ownedKey(artworkKey,value,'poster'),backdropKey:ownedKey(backdropKey,value,'backdrop')}
    : {artworkKey:null,backdropKey:null}
}

/** Desktop publishes only currently admitted revision-qualified keys, never private stream URLs. */
export function projectPairedXtreamMedia(entry: XtreamTitle): RemoteMediaItem {
  const art=wireArt(owner(entry.sourceId,entry.id,entry.kind),entry.artworkKey,entry.backdropArtworkKey)
  return {id:`${entry.sourceId}:${entry.id}`,kind:entry.kind,title:entry.name,year:entry.year??null,
    overview:entry.plot??null,genres:entry.categoryName?[entry.categoryName]:[],rating:entry.rating??null,
    ...art,sourceId:entry.sourceId}
}

export function remoteXtreamArtOwner(row: RemoteMediaItem): Owner | null {
  if (typeof row.sourceId !== 'string' || typeof row.id !== 'string') return null
  const prefix=row.sourceId+':'
  if(!row.id.startsWith(prefix))return null
  return owner(row.sourceId,row.id.slice(prefix.length),row.kind)
}

/** A paired title can remain browsable if an old server does not qualify its artwork keys. */
export function mapPairedXtreamMedia(row: RemoteMediaItem): XtreamTitle | null {
  if(row.kind!=='movie'&&row.kind!=='series'&&row.kind!=='local')return null
  const kind=row.kind==='local'?'movie':row.kind
  const art=row.kind==='local'?{artworkKey:null,backdropKey:null}:wireArt(remoteXtreamArtOwner(row),row.artworkKey,row.backdropKey)
  return {id:row.id,name:row.title,categoryId:null,categoryName:row.genres[0]??'Server Library',year:row.year??null,
    rating:row.rating??null,plot:row.overview??null,extension:'mp4',artworkKey:art.artworkKey??'',
    backdropArtworkKey:art.backdropKey??undefined,sourceId:'kinora-server',kind}
}

/** Navigation cannot disambiguate two rows with the same kind + remote ID. */
export function mapPairedXtreamCatalogue(rows:readonly RemoteMediaItem[]):XtreamTitle[]{
  const mapped=rows.flatMap(row=>mapPairedXtreamMedia(row)??[])
  const counts=new Map<string,number>()
  for(const entry of mapped){
    const key=JSON.stringify([entry.kind,entry.id])
    counts.set(key,(counts.get(key)??0)+1)
  }
  return mapped.filter(entry=>counts.get(JSON.stringify([entry.kind,entry.id]))===1)
}

export type PairedArtworkIdentity={mediaId:string;kind:Kind}
export function pairedArtworkIdentity(contentId?: string): PairedArtworkIdentity | null {
  if(!contentId)return null
  const match=contentId.match(/^(movie|series):xt:kinora-server:(xt-[a-z0-9-]+:[A-Za-z0-9_-]{1,128})$/)
  return match&&match[0]===contentId?{kind:match[1] as Kind,mediaId:match[2]!}:null
}
/** Reserved paired routes never fall back to local provider IPC, even if malformed. */
export function isPairedArtworkContentId(contentId?:string):boolean {
  return Boolean(contentId&&/^(movie|series|episode):xt:kinora-server:/.test(contentId))
}
export function findPairedArtworkRow(rows:readonly RemoteMediaItem[], identity:PairedArtworkIdentity,key:string): RemoteMediaItem | null {
  const matching=rows.filter(row=>(row.kind===identity.kind||(row.kind==='local'&&identity.kind==='movie'))&&row.id===identity.mediaId)
  if(matching.length!==1)return null
  const row=matching[0]!,art=wireArt(remoteXtreamArtOwner(row),row.artworkKey,row.backdropKey)
  return key&&(key===art.artworkKey||key===art.backdropKey)?row:null
}
