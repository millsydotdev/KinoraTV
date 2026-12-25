import type { LocalMediaCatalogue } from './native'

/** Native scanner records epoch seconds; older renderer-shaped data can use milliseconds. */
export function localScanTimeLabel(timestamp: number | null, now = Date.now()): string {
  if (timestamp === null || timestamp === 0) return 'Never scanned'
  if (!Number.isFinite(timestamp) || timestamp < 0) return 'Scan time unavailable'
  const ms=timestamp<1_000_000_000_000?timestamp*1000:timestamp
  if (ms>now+60_000 || !Number.isFinite(new Date(ms).getTime())) return 'Scan time unavailable'
  const seconds=Math.max(0,Math.floor((now-ms)/1000))
  if(seconds<60)return 'Just now'
  const minutes=Math.floor(seconds/60)
  if(minutes<60)return `${minutes}m ago`
  const hours=Math.floor(minutes/60)
  return hours<24?`${hours}h ago`:new Date(ms).toLocaleDateString()
}

/** Only the local adult management surface may expose path text or tooltip. */
export function localFolderPathLabel(folders: readonly string[], reveal: boolean): {text:string;title?:string} {
  if(!folders[0])return {text:'No path configured'}
  return reveal?{text:folders[0],title:folders.join(', ')}:{text:'Folder path hidden'}
}

type Status='checking'|'ready'|'unavailable'
export function localIndexPresentation(catalogue:LocalMediaCatalogue,indexStatus:Status,folderStatus:Status,hasReceipt:boolean){
  if(!hasReceipt)return {label:indexStatus==='checking'||folderStatus==='checking'?'Checking indexed media…':'Indexed media could not be verified',totals:null}
  const count=catalogue.movies.length+(catalogue.music?.length??0)+catalogue.series.reduce((n,series)=>n+series.seasons.reduce((total,season)=>total+season.episodes.length,0),0)
  return {label:indexStatus==='ready'&&folderStatus==='ready'?'Indexed in Kinora':'Last checked index',totals:{count,bytes:catalogue.totalMediaBytes}}
}
