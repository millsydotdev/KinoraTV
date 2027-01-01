/**
 * Bounded, credential-free music catalogue records. Kept separate from the
 * movie/series cache: music is not a playable video item or an audio URL.
 */
import {mediaServerFetch,requireMediaServerCatalogueAccess} from './transport'
import type {MediaServerType} from './types'
import type {AudioTrackState} from '../../state/mediaLibrary'
import {smartMusicDraft, type SmartMusicDraft} from '../localSmartMusicPlaylists'
import {orderAlbumTracks} from '../localMusicBrowse'
import {MAX_PLAYLIST_TRACKS} from '../localMusicPlaylists'

export interface MediaServerMusicTrack {
  readonly serverId: string
  readonly serverType: MediaServerType
  readonly libraryId: string
  readonly id: string
  readonly title: string
  readonly artist: string | null
  readonly album: string | null
  readonly durationMs: number | null
  readonly trackNumber: number | null
  readonly discNumber: number | null
}
export interface MediaServerMusicCatalogue {
  readonly serverId: string
  readonly serverType: MediaServerType
  readonly libraryId: string
  readonly catalogueGeneration: string | null
  readonly tracks: readonly MediaServerMusicTrack[]
}

const PAGE_SIZE=200
const MAX_ROWS=25_000
const MAX_PAGES=256
const CONTROL=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
export const musicCatalogueId=(value:unknown):value is string => typeof value==='string'&&
  /^[A-Za-z0-9._-]{1,256}$/.test(value)&&value!=='.'&&value!=='..'

export const MEDIA_SERVER_AUDIO_REF_PREFIX = 'kinora-ms-audio://'

export function makeMediaServerMusicTrackId(track: Pick<MediaServerMusicTrack, 'serverId' | 'libraryId' | 'id'>): string {
  return `ms:${track.serverId}:${track.libraryId}:${track.id}`
}

export function makeMediaServerMusicStreamRef(serverId: string, libraryId: string, trackId: string): string {
  if (!musicCatalogueId(serverId) || !musicCatalogueId(libraryId) || !musicCatalogueId(trackId)) {
    throw Error('Invalid media-server music track identity.')
  }
  return `${MEDIA_SERVER_AUDIO_REF_PREFIX}${serverId}/${libraryId}/${trackId}`
}

export function parseMediaServerMusicStreamRef(
  value: string | null | undefined,
): { serverId: string; libraryId: string; trackId: string } | null {
  if (typeof value !== 'string' || !value.startsWith(MEDIA_SERVER_AUDIO_REF_PREFIX)) return null
  const parts = value.slice(MEDIA_SERVER_AUDIO_REF_PREFIX.length).split('/')
  if (parts.length !== 3) return null
  const [serverId, libraryId, trackId] = parts
  if (!musicCatalogueId(serverId) || !musicCatalogueId(libraryId) || !musicCatalogueId(trackId)) return null
  return { serverId, libraryId, trackId }
}

export function mediaServerMusicAudioTrack(track: MediaServerMusicTrack, serverName?: string): AudioTrackState {
  const provider = [track.artist, track.album].filter(Boolean).join(' · ') || serverName?.trim() || 'Media Server Music'
  return {
    id: makeMediaServerMusicTrackId(track),
    name: track.title,
    provider,
    streamUrl: makeMediaServerMusicStreamRef(track.serverId, track.libraryId, track.id),
    mediaType: 'music',
  }
}

const musicCompare=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'}).compare
const musicKey=(value:string|null)=>value?.normalize('NFC').trim().toLowerCase()??''

/** Apply a device-local smart rule to one already-authorized current server catalogue.
 * This selects tracks for Kinora's local queue; it never creates or writes a provider playlist.
 */
export function resolveMediaServerSmartMusic(
  rule:SmartMusicDraft,catalogue:MediaServerMusicCatalogue,
):{count:number;tracks:MediaServerMusicTrack[]}{
  if(!musicCatalogueId(catalogue.serverId)||!musicCatalogueId(catalogue.libraryId)||
    !['jellyfin','emby','plex'].includes(catalogue.serverType)||!Array.isArray(catalogue.tracks)){
    throw Error('Invalid current media-server music catalogue.')
  }
  const validRule=smartMusicDraft(rule)
  if(!validRule)throw Error('Invalid local smart music rule.')
  const needle=musicKey(validRule.query)
  if(!needle)return {count:0,tracks:[]}
  const seen=new Set<string>()
  for(const track of catalogue.tracks){
    if(track.serverId!==catalogue.serverId||track.libraryId!==catalogue.libraryId||track.serverType!==catalogue.serverType||
      !musicCatalogueId(track.id)||typeof track.title!=='string'||!track.title.trim()||seen.has(track.id)){
      throw Error('Invalid current media-server music catalogue.')
    }
    seen.add(track.id)
  }
  const matches=catalogue.tracks.filter(track=>validRule.field==='any'
    ? [track.title,track.artist,track.album].some(value=>musicKey(value).includes(needle))
    : musicKey(track[validRule.field]??'').includes(needle))
  if(validRule.sort==='title'){
    matches.sort((a,b)=>musicCompare(a.title,b.title)||a.serverType.localeCompare(b.serverType)||
      a.serverId.localeCompare(b.serverId)||a.libraryId.localeCompare(b.libraryId)||a.id.localeCompare(b.id))
  }else{
    const groups=new Map<string,MediaServerMusicTrack[]>()
    for(const track of matches){
      const key=JSON.stringify([track.serverType,track.serverId,track.libraryId,musicKey(track.artist),musicKey(track.album)])
      const group=groups.get(key)
      if(group)group.push(track)
      else groups.set(key,[track])
    }
    matches.splice(0,matches.length,...[...groups].sort(([a],[b])=>musicCompare(a,b))
      .flatMap(([,group])=>orderAlbumTracks(group.sort((a,b)=>a.id.localeCompare(b.id)))))
  }
  return {count:matches.length,tracks:matches.slice(0,MAX_PLAYLIST_TRACKS)}
}

function mappingError():never{throw Error('Media server returned an invalid music catalogue.')}
function text(value:unknown,max=1024):string|null{
  if(value===null||value===undefined||value==='')return null
  if(typeof value!=='string'||value.length>max||CONTROL.test(value))return mappingError()
  return value.trim()||null
}
function position(value:unknown):number|null{
  if(value===undefined||value===null||value===0)return null
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1||value>10_000)return mappingError()
  return value
}
function duration(value:unknown,ticks:boolean):number|null{
  if(value===undefined||value===null)return null
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)return mappingError()
  return ticks?Math.round(value/10_000):value
}
export function readMusicTrack(row:unknown,serverType:MediaServerType,serverId:string,libraryId:string):MediaServerMusicTrack{
  if(!['jellyfin','emby','plex'].includes(serverType)||!musicCatalogueId(serverId)||!musicCatalogueId(libraryId)||!row||typeof row!=='object'||Array.isArray(row))return mappingError()
  const record=row as Record<string,unknown>
  const plex=serverType==='plex'
  if(plex?record.type!=='track':record.Type!=='Audio'||record.MediaType!==undefined&&record.MediaType!=='Audio')return mappingError()
  const rawId=plex?record.ratingKey:record.Id
  const id=plex&&typeof rawId==='number'&&Number.isSafeInteger(rawId)&&rawId>=0?String(rawId):rawId
  const title=text(plex?record.title:record.Name)
  if(!musicCatalogueId(id)||!title)return mappingError()
  let artist:string|null
  if(plex)artist=text(record.grandparentTitle)
  else if(record.Artists===undefined||record.Artists===null)artist=text(record.AlbumArtist)
  else {
    if(!Array.isArray(record.Artists)||record.Artists.length>32)return mappingError()
    const names=record.Artists.map(value=>text(value,256))
    if(names.some(value=>value===null))return mappingError()
    artist=text(names.join(' · '))??text(record.AlbumArtist)
  }
  return Object.freeze({
    serverId,serverType,libraryId,id,title,artist,
    album:text(plex?record.parentTitle:record.Album),
    durationMs:duration(plex?record.duration:record.RunTimeTicks,!plex),
    trackNumber:position(plex?record.index:record.IndexNumber),
    discNumber:position(plex?record.parentIndex:record.ParentIndexNumber),
  })
}

/** A complete explicit track query only. Never fall back to artists/albums,
 * silently filter malformed rows, infer a short page's total, or retain URLs.
 * The server is not an atomic snapshot; reject changed totals/duplicate IDs
 * and recheck the exact local owner before and after every awaited operation.
 */
export async function readMusicLibraryPages(
  url:string,headers:Record<string,string>,serverType:MediaServerType,serverId:string,libraryId:string,isCurrent:()=>boolean,
):Promise<readonly MediaServerMusicTrack[]>{
  if(!['jellyfin','emby','plex'].includes(serverType)||!musicCatalogueId(serverId)||!musicCatalogueId(libraryId))return mappingError()
  const plex=serverType==='plex',seen=new Set<string>(),tracks:MediaServerMusicTrack[]=[]
  const owner=()=>{if(!isCurrent())throw Error('Music source changed before its catalogue finished.')}
  let offset=0,expectedTotal:number|undefined
  for(let page=0;page<MAX_PAGES;page++){
    owner()
    const pageUrl=new URL(url)
    pageUrl.searchParams.set(plex?'X-Plex-Container-Start':'StartIndex',String(offset))
    pageUrl.searchParams.set(plex?'X-Plex-Container-Size':'Limit',String(PAGE_SIZE))
    if(!plex)pageUrl.searchParams.set('EnableTotalRecordCount','true')
    const response=await mediaServerFetch(pageUrl.toString(),{headers})
    owner()
    requireMediaServerCatalogueAccess(response,'Music catalogue request failed.')
    const data=await response.json<unknown>()
    owner()
    if(!data||typeof data!=='object'||Array.isArray(data))return mappingError()
    const record=data as Record<string,unknown>
    const container=plex?record.MediaContainer:record
    if(!container||typeof container!=='object'||Array.isArray(container))return mappingError()
    const c=container as Record<string,unknown>
    const rows=plex?(c.Metadata===undefined&&c.size===0?[]:c.Metadata):c.Items
    const reportedOffset=plex?c.offset:c.StartIndex
    const total=plex?(c.totalSize===undefined&&offset===0&&c.size===0?0:c.totalSize):c.TotalRecordCount
    if(!Array.isArray(rows)||rows.length>PAGE_SIZE||offset+rows.length>MAX_ROWS||
      reportedOffset!==undefined&&reportedOffset!==offset||
      plex&&c.size!==undefined&&c.size!==rows.length||
      typeof total!=='number'||!Number.isSafeInteger(total)||total<offset+rows.length||total>MAX_ROWS||
      expectedTotal!==undefined&&expectedTotal!==total||
      plex&&(offset>0||offset+rows.length<total)&&reportedOffset===undefined)return mappingError()
    expectedTotal=total
    for(const row of rows){
      const track=readMusicTrack(row,serverType,serverId,libraryId)
      if(seen.has(track.id))return mappingError()
      seen.add(track.id);tracks.push(track)
    }
    offset+=rows.length
    if(offset===total){owner();return Object.freeze(tracks)}
    if(rows.length===0)return mappingError()
  }
  return mappingError()
}
