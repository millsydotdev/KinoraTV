// stalker.ts - Frontend portal management, MAC formatting, channel mapping, and storage for MAG / Stalker portals.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { ownedStalkerStreamUrl, parseOwnedStalkerStreamUrl, loadOwnedStalkerArtwork, type OwnedStalkerSourceReceipt, type PlaylistChannel, type PlaylistReport, type StalkerCatalogue, type StalkerChannel, type StalkerVodItem } from './native'
import { playlistChannelId } from '../state/playlists'
import type { Channel, Programme } from '../data/types'

export interface StalkerCapabilities {
  supportsItv: boolean
  supportsVod: boolean
  supportsEpg: boolean
  supportsCatchup: boolean
  serverVersion?: string | null
}

export interface StalkerEpgProgramme {
  id: string
  channelId: string
  name: string
  time: string
  timeTo: string
  duration: number
  desc?: string | null
}

export interface SavedStalkerPortal {
  id: string
  portalUrl: string
  mac: string
  label?: string
  lastConnected?: string
  channelCount?: number
  vodCount?: number
  expDate?: string | null
}

export const STALKER_PORTALS_STORAGE_KEY = 'kinora.stalker.portals.v1'
export const STALKER_VOD_STORAGE_KEY = 'kinora.stalker.vod.v1'

export interface StalkerVodEntry {
  id: string
  portalUrl: string
  portalName: string
  name: string
  cmd: string
  poster: string | null
  year: number | null
  categoryId: string | null
  streamUrl: string
}

// Current native receipt projections are memory-only. Old localStorage
// rows contained global raw IDs and commands, so never admit them as playback
// authority or guess a source when migrating historical references.
const ownedVod = new Map<string,{publication:number;rows:StalkerVodEntry[]}>()
const ownerWatermark = new Map<string,number>()
// Stable route-safe reference: UTF-8 hex avoids a second router decode of raw %2F or %25.
const referenceRaw=(value:string)=>Array.from(new TextEncoder().encode(value),byte=>byte.toString(16).padStart(2,'0')).join('')
type StalkerChannelAuthority = {ownerId:string;publication:number;itemId:string;channelId:string;tvgId:string|null;logo:string|null;streamUrl:string}
const ownedChannels = new Map<string,Map<string,StalkerChannelAuthority>>()
export function isStalkerChannel(channel:Channel):boolean {
  return Boolean((channel.id.startsWith('stalker-')||channel.id.includes('~stalker-')) || channel.streamUrl && ['stalker://','stalker-owned://','stalker-vod://','stalker-catchup://','stalker-owned-catchup://'].some(prefix=>channel.streamUrl?.startsWith(prefix)) || channel.sourceId && ownedChannels.has(channel.sourceId))
}
export function currentStalkerChannelAuthority(channel:Channel):StalkerChannelAuthority|null {
  if(!channel.sourceId)return null
  const receipt=ownedChannels.get(channel.sourceId)?.get(channel.id)
  return receipt&&receipt.streamUrl===channel.streamUrl&&currentOwnedStalkerPublication(receipt.ownerId)===receipt.publication?receipt:null
}
const artHandles=new Map<string,Set<string>>()
const artHandle=(owner:string,publication:number,role:'logo'|'poster',item:string)=>'stalker-art://'+owner+'/'+publication+'/'+role+'/'+encodeURIComponent(item)
export const isOwnedStalkerArtwork=(url?:string|null):boolean=>Boolean(url?.startsWith('stalker-art://'))
export function isCurrentStalkerArtwork(url:string):boolean {
  const owner=url.split('/')[2]
  return Boolean(owner && artHandles.get(owner)?.has(url))
}
export function isExactStalkerPoster(contentId:string|undefined,url:string):boolean {
  return Boolean(contentId&&loadStalkerVodItems().some(row=>contentId==='movie:stalker:'+row.id&&row.poster===url&&isCurrentStalkerArtwork(url)))
}
export function isExactStalkerLogo(channel:Channel):boolean {
  const receipt=currentStalkerChannelAuthority(channel)
  return Boolean(receipt?.logo&&channel.logoUrl===receipt.logo&&isCurrentStalkerArtwork(receipt.logo))
}
export function currentStalkerVodEntry(row:StalkerVodEntry):StalkerVodEntry|null {
  const ref=parseOwnedStalkerStreamUrl(row.streamUrl)
  const current=findStalkerVodItem(row.id)
  return ref&&ref.role==='vod'&&current&&current.streamUrl===row.streamUrl&&currentOwnedStalkerPublication(ref.ownerId)===ref.publication ? current : null
}
export function isCurrentStalkerVodEntry(row:StalkerVodEntry):boolean {
  return Boolean(currentStalkerVodEntry(row))
}
const pendingArtwork=new Map<string,Promise<string|null>>()
export async function resolveOwnedStalkerArtwork(url:string):Promise<string|null> {
  if(!isCurrentStalkerArtwork(url))return null
  let pending=pendingArtwork.get(url)
  if(!pending){
    const match=/^stalker-art:\/\/([^/]+)\/(\d+)\/(logo|poster)\/([^/]+)$/.exec(url)
    if(!match)return null
    const [,owner,publication,role,item]=match
    try { pending=loadOwnedStalkerArtwork(owner!,Number(publication),role as 'logo'|'poster',decodeURIComponent(item!)) }
    catch{return null}
    pendingArtwork.set(url,pending)
    void pending.finally(()=>{if(pendingArtwork.get(url)===pending)pendingArtwork.delete(url)})
  }
  const result=await pending
  return isCurrentStalkerArtwork(url)?result:null
}
let stalkerRevision=0
export const getStalkerRevision=()=>stalkerRevision
export function subscribeStalkerRevision(listener:()=>void):()=>void {
  if(typeof window==='undefined')return ()=>{}
  window.addEventListener('kinora:stalker-vod-updated',listener)
  return ()=>window.removeEventListener('kinora:stalker-vod-updated',listener)
}
const notifyVod=()=>{ stalkerRevision++; if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('kinora:stalker-vod-updated')) }

export function loadStalkerVodItems(): StalkerVodEntry[] {
  return [...ownedVod.values()].flatMap(entry=>entry.rows)
}
export function publishOwnedStalkerVod(receipt:OwnedStalkerSourceReceipt):boolean {
  const {source,catalogue}=receipt
  if(source.id!==catalogue.ownerId || catalogue.publication<=(ownerWatermark.get(source.id)??0))return false
  const rows=catalogue.vod.map((row):StalkerVodEntry=>{
    const year=row.year===null?null:Number(row.year)
    return {id:`stalker-vod-${source.id}.${referenceRaw(row.id)}`,portalUrl:'',portalName:source.name,name:row.name,
      cmd:'',poster:row.hasPoster?artHandle(source.id,catalogue.publication,'poster',row.id):null,year:year!==null&&Number.isInteger(year)&&year>=1800&&year<=2500?year:null,categoryId:row.categoryId,
      streamUrl:ownedStalkerStreamUrl({ownerId:source.id,role:'vod',itemId:row.id,publication:catalogue.publication})}
  })
  artHandles.set(source.id,new Set([
    ...rows.flatMap(row=>row.poster?[row.poster]:[]),
    ...catalogue.channels.flatMap(row=>row.hasLogo?[artHandle(source.id,catalogue.publication,'logo',row.id)]:[]),
  ]))
  const channels=new Map<string,StalkerChannelAuthority>()
  for(const [i,row] of catalogue.channels.entries()){
    const saved=source.channels[i]!
    const channelId=playlistChannelId(source.id,saved.key)
    channels.set(channelId,Object.freeze({ownerId:source.id,publication:catalogue.publication,itemId:row.id,channelId,tvgId:saved.tvgId,
      logo:row.hasLogo?artHandle(source.id,catalogue.publication,'logo',row.id):null,
      streamUrl:ownedStalkerStreamUrl({ownerId:source.id,role:'live',itemId:row.id,publication:catalogue.publication})}))
  }
  ownedChannels.set(source.id,channels)
  rows.forEach(row=>Object.freeze(row))
  ownerWatermark.set(source.id,catalogue.publication)
  ownedVod.set(source.id,{publication:catalogue.publication,rows})
  notifyVod()
  return true
}
export function retireOwnedStalkerVod(ownerId:string):void {
  artHandles.delete(ownerId)
  ownedChannels.delete(ownerId)
  if(ownedVod.delete(ownerId))notifyVod()
}
export function retainOwnedStalkerSources(owners:readonly string[]):void {
  const current=new Set(owners)
  let changed=false
  for(const owner of ownedVod.keys())if(!current.has(owner)){ownedVod.delete(owner);artHandles.delete(owner);ownedChannels.delete(owner);changed=true}
  if(changed)notifyVod()
}
export function currentOwnedStalkerPublication(ownerId:string):number|null {
  return ownedVod.get(ownerId)?.publication??null
}
export function ownedStalkerReport(receipt:OwnedStalkerSourceReceipt):PlaylistReport {
  const {source,catalogue}=receipt
  return {
    channels:catalogue.channels.map((row,i)=>{
      const saved=source.channels[i]!
      return {key:saved.key,tvgId:saved.tvgId,name:saved.name,group:saved.group,logo:row.hasLogo?artHandle(source.id,catalogue.publication,'logo',row.id):null,language:null,country:null,chno:saved.chno,
        broadcastRole:'channel',streamUrl:ownedStalkerStreamUrl({ownerId:source.id,role:'live',itemId:row.id,publication:catalogue.publication}),streamDisplay:'stalker-owned://stream'}
    }),
    skipped:source.skipped,duplicates:source.duplicates,warnings:[],host:null,
  }
}

/** Historical raw VOD rows remain quarantined; no new write to that store. */
export function saveStalkerVodItems(_portalUrl:string,_portalName:string,_catalogue:StalkerCatalogue):StalkerVodEntry[] { return [] }
export function removeStalkerVodForPortal(_portalUrl:string):void {
  // Legacy URL cannot identify an exact owner; leave historical bytes untouched.
}

export function findStalkerVodItem(id: string): StalkerVodEntry | undefined {
  return loadStalkerVodItems().find((it) => it.id === id)
}

/**
 * Normalizes user input into a formatted MAC address string (e.g. 00:1A:79:AB:CD:EF).
 * Strips non-hex characters, slices to 12 characters, inserts colons, and transforms to uppercase.
 */
export function formatMacInput(raw: string): string {
  const hexOnly = raw.replace(/[^0-9a-fA-F]/g, '').slice(0, 12).toUpperCase()
  const segments: string[] = []
  for (let i = 0; i < hexOnly.length; i += 2) {
    segments.push(hexOnly.slice(i, i + 2))
  }
  return segments.join(':')
}

/**
 * Validates whether a given string is a valid 6-byte hexadecimal MAC address.
 */
export function isValidMacAddress(mac: string): boolean {
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(mac.trim())
}

/**
 * Retrieves saved Stalker portals from local storage.
 */
export function loadSavedStalkerPortals(): SavedStalkerPortal[] {
  try {
    const raw = localStorage.getItem(STALKER_PORTALS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((p): p is SavedStalkerPortal =>
      typeof p === 'object' &&
      p !== null &&
      typeof p.id === 'string' &&
      typeof p.portalUrl === 'string' &&
      typeof p.mac === 'string'
    )
  } catch {
    return []
  }
}

/**
 * Saves or updates a Stalker portal in local storage.
 */
export function saveStalkerPortal(portal: SavedStalkerPortal): void {
  try {
    const existing = loadSavedStalkerPortals()
    const index = existing.findIndex((p) => p.id === portal.id || (p.portalUrl === portal.portalUrl && p.mac === portal.mac))
    if (index >= 0) {
      existing[index] = { ...existing[index], ...portal }
    } else {
      existing.push(portal)
    }
    localStorage.setItem(STALKER_PORTALS_STORAGE_KEY, JSON.stringify(existing))
  } catch {
    // Fail safely if storage quota is exceeded
  }
}

/**
 * Removes a saved Stalker portal by ID.
 */
export function removeSavedStalkerPortal(id: string): void {
  try {
    const existing = loadSavedStalkerPortals()
    const filtered = existing.filter((p) => p.id !== id)
    localStorage.setItem(STALKER_PORTALS_STORAGE_KEY, JSON.stringify(filtered))
  } catch {
    // Fail safely
  }
}

/**
 * Maps Stalker channels into Kinora Channel format for seamless display in Live TV.
 */
export function mapStalkerToKinoraChannels(catalogue: StalkerCatalogue): Channel[] {
  const genreMap = new Map<string, string>()
  for (const g of catalogue.genres) {
    genreMap.set(g.id, g.title)
  }

  return catalogue.channels.map((c: StalkerChannel, index: number): Channel => {
    const groupName = genreMap.get(c.genreId) || 'Uncategorised'
    const number = c.number > 0 ? c.number : index + 1
    return {
      id: `stalker-${encodeURIComponent(c.id)}`,
      name: c.name || `Channel ${number}`,
      number,
      group: groupName,
      categories: [groupName],
      streamUrl: `stalker://${encodeURIComponent(c.cmd)}`,
      logoUrl: c.logo || null,
      mark: { text: 'STALKER', tone: 'accent' },
      hd: /\b(?:hd|fhd|1080p|720p|uhd|4k)\b/i.test(c.name),
      sourceId: null,
      tvgId: null,
    }
  })
}

/**
 * Converts a Stalker catalogue into a PlaylistReport compatible with store.addPlaylist.
 */
export function stalkerToPlaylistReport(catalogue: StalkerCatalogue): PlaylistReport {
  const genreMap = new Map<string, string>()
  for (const g of catalogue.genres) {
    genreMap.set(g.id, g.title)
  }

  const channels: PlaylistChannel[] = catalogue.channels.map((c: StalkerChannel, i: number) => {
    const group = genreMap.get(c.genreId) || 'Uncategorised'
    const safeUrl = `stalker://${encodeURIComponent(c.cmd)}`
    return {
      key: `stalker-${c.id}-${i}`,
      tvgId: `stalker:${c.id}`,
      name: c.name,
      group,
      logo: c.logo || null,
      language: null,
      country: null,
      chno: c.number > 0 ? c.number : i + 1,
      streamUrl: safeUrl,
      streamDisplay: 'stalker://stream',
    }
  })

  return {
    channels,
    skipped: 0,
    duplicates: 0,
    warnings: [],
    host: null,
  }
}

/**
 * Maps Stalker VOD items to a normalized representation for movies and on-demand titles.
 */
export function mapStalkerVodToItems(catalogue: StalkerCatalogue): Array<{
  id: string
  name: string
  cmd: string
  poster: string | null
  year: number | null
  categoryId: string | null
  streamUrl: string
}> {
  return catalogue.vod.map((item: StalkerVodItem) => {
    const parsedYear = item.year ? parseInt(item.year, 10) : null
    const year = Number.isNaN(parsedYear) ? null : parsedYear
    return {
      id: `stalker-vod-${encodeURIComponent(item.id)}`,
      name: item.name,
      cmd: item.cmd,
      poster: item.poster,
      year,
      categoryId: item.categoryId,
      streamUrl: `stalker-vod://${encodeURIComponent(item.cmd)}`,
    }
  })
}

/**
 * Maps Stalker EPG timetable entries into Kinora Programme format.
 */
export function mapStalkerEpgToProgrammes(
  epgList: StalkerEpgProgramme[],
  channelId: string,
): Programme[] {
  return epgList.flatMap((item, index) => {
    const startMs = parseStalkerTimestamp(item.time)
    const endMs = parseStalkerTimestamp(item.timeTo)
    if (startMs === null || endMs === null || endMs <= startMs) return []

    return [{
      id: `stalker-epg-${item.id || index}`,
      channelId,
      title: item.name || 'Untitled Programme',
      start: startMs,
      stop: endMs,
      desc: item.desc || '',
      category: 'General',
      episode: null,
    }]
  })
}

function parseStalkerTimestamp(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:?\d{2})?$/i.exec(value.trim())
  if (!match) return null
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = '', zone = 'Z'] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const second = Number(secondText)
  const millisecond = Number((fraction.slice(1) + '00').slice(0, 3))
  const local = new Date(0)
  local.setUTCFullYear(year, month - 1, day)
  local.setUTCHours(hour, minute, second, millisecond)
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day ||
      hour > 23 || minute > 59 || second > 59) return null

  const normalized = value.trim().replace(' ', 'T')
  const timestamp = Date.parse(`${normalized}${zone === 'Z' && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? 'Z' : ''}`)
  return Number.isFinite(timestamp) ? timestamp : null
}

/**
 * Builds a catch-up playback request descriptor for Stalker archive streams.
 */
export function buildStalkerCatchupRequest(
  cmd: string,
  startTimestampSec: number,
  durationSec: number,
): { cmd: string; start: number; duration: number } {
  return {
    cmd,
    start: startTimestampSec,
    duration: Math.max(60, durationSec),
  }
}

/** Builds a routed stalker-catchup:// URL handled directly by native.ts openStream(). */
export function buildStalkerCatchupUrl(
  cmd: string,
  startTimestampSec: number,
  durationSec: number,
): string {
  const req = buildStalkerCatchupRequest(cmd, startTimestampSec, durationSec)
  const params = new URLSearchParams({
    cmd: req.cmd,
    start: String(req.start),
    dur: String(req.duration),
  })
  return `stalker-catchup://archive?${params.toString()}`
}
